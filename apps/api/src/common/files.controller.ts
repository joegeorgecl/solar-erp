import { BadRequestException, Body, Controller, Get, NotFoundException, Post, Req, Res } from '@nestjs/common';
import { IsIn, IsString, MaxLength } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import type { Request, Response } from 'express';
import { Auth, AuthContext } from './auth';

/** Where uploaded files live. On the VPS point UPLOAD_DIR at a backed-up disk (or swap this for S3 later). */
export const UPLOAD_DIR = resolve(process.env.UPLOAD_DIR ?? resolve(__dirname, '../../../../.data/uploads'));

const TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
const MAX_BYTES = 4 * 1024 * 1024;

class UploadDto {
  @IsIn(['visit', 'closure', 'project', 'claim', 'payment', 'ticket', 'form']) kind: 'visit' | 'closure' | 'project' | 'claim' | 'payment' | 'ticket' | 'form';
  /** data:image/jpeg;base64,... (the browser shrinks photos before sending); PDFs only for documents */
  @IsString() @MaxLength(6_000_000) data: string;
}

/** A key is "<companyId>/<kind>/<yyyy-mm>/<uuid>.<ext>"; true if it is a well-formed key of this company. */
export function ownsKey(companyId: string, key: string) {
  return new RegExp(`^${companyId}/[a-z]+/\\d{4}-\\d{2}/[0-9a-f-]{36}\\.(jpg|png|webp|pdf)$`).test(key);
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
