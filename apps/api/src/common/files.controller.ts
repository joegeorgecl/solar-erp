import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req, Res } from '@nestjs/common';
import { IsIn, IsInt, IsString, Max, MaxLength, Min } from 'class-validator';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import type { Request, Response } from 'express';
import { Auth, AuthContext, Public } from './auth';

/** Where uploaded files live. On the VPS point UPLOAD_DIR at a backed-up disk (or swap this for S3 later). */
export const UPLOAD_DIR = resolve(process.env.UPLOAD_DIR ?? resolve(__dirname, '../../../../.data/uploads'));

const TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
const MAX_BYTES = 4 * 1024 * 1024;

/** Videos (a 360° roof walk-round) go up in pieces small enough for the usual request limits. */
const VIDEO_TYPES: Record<string, string> = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm' };
export const VIDEO_PART = 4 * 1024 * 1024;
export const MAX_VIDEO = 200 * 1024 * 1024;
export const isVideoKey = (key: string) => /\.(mp4|mov|webm)$/.test(key);

class VideoStartDto {
  @IsIn(['form']) kind: 'form';
  @IsIn(Object.keys(VIDEO_TYPES)) type: string;
  @IsInt() @Min(1) @Max(MAX_VIDEO, { message: 'The video is too big (200 MB at most). Record a shorter one or at a lower quality.' }) size: number;
}

class VideoPartDto {
  @IsInt() @Min(0) @Max(Math.ceil(MAX_VIDEO / VIDEO_PART)) index: number;
  @IsString() @MaxLength(6_000_000) data: string; // base64 of one piece
}

const sign = (key: string, exp: number) => createHmac('sha256', process.env.JWT_SECRET!).update(`file:${key}:${exp}`).digest('base64url');

class UploadDto {
  @IsIn(['visit', 'closure', 'project', 'claim', 'payment', 'ticket', 'form']) kind: 'visit' | 'closure' | 'project' | 'claim' | 'payment' | 'ticket' | 'form';
  /** data:image/jpeg;base64,... (the browser shrinks photos before sending); PDFs only for documents */
  @IsString() @MaxLength(6_000_000) data: string;
}

/** A key is "<companyId>/<kind>/<yyyy-mm>/<uuid>.<ext>"; true if it is a well-formed key of this company. */
export function ownsKey(companyId: string, key: string) {
  return new RegExp(`^${companyId}/[a-z]+/\\d{4}-\\d{2}/[0-9a-f-]{36}\\.(jpg|png|webp|pdf|mp4|mov|webm)$`).test(key);
}

@Controller('files')
export class FilesController {
  @Post()
  upload(@Auth() auth: AuthContext, @Body() dto: UploadDto) {
    const m = dto.data.match(/^data:([a-z/]+);base64,(.+)$/);
    const ext = m && TYPES[m[1]];
    if (!m || !ext || (ext === 'pdf' && dto.kind === 'visit')) {
      throw new BadRequestException(dto.kind !== 'visit' ? 'Send a PDF or a JPEG, PNG or WebP image' : 'Send a JPEG, PNG or WebP image');
    }
    const bytes = Buffer.from(m[2], 'base64');
    if (bytes.length > MAX_BYTES) throw new BadRequestException('The file is too big (4 MB at most)');
    if (ext === 'pdf' && bytes.subarray(0, 5).toString() !== '%PDF-') throw new BadRequestException('That file is not a PDF');
    const key = `${auth.companyId}/${dto.kind}/${new Date().toISOString().slice(0, 7)}/${randomUUID()}.${ext}`;
    const path = resolve(UPLOAD_DIR, key);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
    return { key };
  }

  /** Starts a video upload; the pieces follow in order, then finish. */
  @Post('video/start')
  videoStart(@Auth() auth: AuthContext, @Body() dto: VideoStartDto) {
    const id = randomUUID();
    const dir = resolve(UPLOAD_DIR, auth.companyId, 'tmp');
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolve(dir, `${id}.part`), '');
    writeFileSync(resolve(dir, `${id}.json`), JSON.stringify({ kind: dto.kind, ext: VIDEO_TYPES[dto.type], size: dto.size, by: auth.id }));
    return { id, partSize: VIDEO_PART };
  }

  @Post('video/:id/part')
  videoPart(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VideoPartDto) {
    const { part, meta } = this.pending(auth, id);
    const bytes = Buffer.from(dto.data, 'base64');
    const have = statSync(part).size;
    if (have !== dto.index * VIDEO_PART) throw new BadRequestException('A piece of the video went missing. Upload it again.');
    if (bytes.length > VIDEO_PART || have + bytes.length > meta.size) throw new BadRequestException('That piece is too big');
    appendFileSync(part, bytes);
    return { received: have + bytes.length };
  }

  @Post('video/:id/finish')
  videoFinish(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    const { part, info, meta } = this.pending(auth, id);
    const size = statSync(part).size;
    const head = Buffer.alloc(12);
    const fd = openSync(part, 'r');
    readSync(fd, head, 0, 12, 0);
    closeSync(fd);
    const looksRight = meta.ext === 'webm' ? head.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) : head.subarray(4, 8).toString() === 'ftyp';
    if (size !== meta.size || !looksRight) {
      unlinkSync(part); unlinkSync(info);
      throw new BadRequestException(size !== meta.size ? 'The video did not arrive whole. Upload it again.' : 'That file is not a video');
    }
    const key = `${auth.companyId}/${meta.kind}/${new Date().toISOString().slice(0, 7)}/${randomUUID()}.${meta.ext}`;
    const path = resolve(UPLOAD_DIR, key);
    mkdirSync(dirname(path), { recursive: true });
    renameSync(part, path);
    unlinkSync(info);
    return { key };
  }

  /** A link that plays a video without the login header (a <video> tag cannot send one); good for two hours. */
  @Get('link')
  link(@Auth() auth: AuthContext, @Query('key') key: string) {
    if (typeof key !== 'string' || !ownsKey(auth.companyId, key)) throw new NotFoundException('File not found');
    const exp = Math.floor(Date.now() / 1000) + 2 * 3600;
    return { url: `/api/files/signed/${key}?exp=${exp}&sig=${sign(key, exp)}` };
  }

  @Public()
  @Get('signed/*path')
  signed(@Req() req: Request, @Res() res: Response, @Query('exp') exp: string, @Query('sig') sig: string) {
    const key = decodeURIComponent(req.path.replace(/^.*?\/files\/signed\//, ''));
    const e = Number(exp);
    const want = Buffer.from(sign(key, e));
    const got = Buffer.from(String(sig ?? ''));
    if (!Number.isInteger(e) || e < Date.now() / 1000 || want.length !== got.length || !timingSafeEqual(want, got)) throw new NotFoundException('This link has expired. Open the page again.');
    if (!/^[0-9a-f-]{36}\/[a-z]+\/\d{4}-\d{2}\/[0-9a-f-]{36}\.[a-z0-9]+$/.test(key)) throw new NotFoundException('File not found');
    const path = resolve(UPLOAD_DIR, key);
    if (!path.startsWith(UPLOAD_DIR + sep) || !existsSync(path)) throw new NotFoundException('File not found');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(path, { dotfiles: 'allow' }); // answers Range requests, so the video can start before it has all arrived
  }

  /** An upload in progress belongs to its company and the person who started it. */
  private pending(auth: AuthContext, id: string) {
    const dir = resolve(UPLOAD_DIR, auth.companyId, 'tmp');
    const part = resolve(dir, `${id}.part`), info = resolve(dir, `${id}.json`);
    if (!existsSync(part) || !existsSync(info)) throw new NotFoundException('That upload has expired. Start again.');
    const meta = JSON.parse(readFileSync(info, 'utf8')) as { kind: string; ext: string; size: number; by: string };
    if (meta.by !== auth.id) throw new NotFoundException('That upload has expired. Start again.');
    return { part, info, meta };
  }

  /** GET /api/files/<key>. Only people of the same company can read a file. */
  @Get('*path')
  read(@Auth() auth: AuthContext, @Req() req: Request, @Res() res: Response) {
    const key = decodeURIComponent(req.path.replace(/^.*?\/files\//, ''));
    if (!ownsKey(auth.companyId, key)) throw new NotFoundException('File not found');
    const path = resolve(UPLOAD_DIR, key);
    if (!path.startsWith(UPLOAD_DIR + sep) || !existsSync(path)) throw new NotFoundException('File not found');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.sendFile(path, { dotfiles: 'allow' }); // the upload folder sits under .data; the key itself was checked above
  }
}
