import { BadRequestException, Body, Controller, Get, Post, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { IsEmail, IsString, MinLength } from 'class-validator';
import * as bcrypt from 'bcryptjs';
import { AnyAccount, Auth, AuthContext, Public, TokenPayload } from '../common/auth';
import { PrismaService } from '../prisma/prisma.service';

class LoginDto {
  @IsEmail() email: string;
  @IsString() password: string;
}

class ChangePasswordDto {
  @IsString() currentPassword: string;
  @IsString() @MinLength(8) newPassword: string;
}

@Controller('auth')
export class AuthController {
  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
  ) {}

  /** One login for everyone. The email decides whether it's a platform admin or which company the user belongs to. */
  @Public()
  @Post('login')
  async login(@Body() dto: LoginDto) {
    const email = dto.email.trim().toLowerCase();
    const wrong = new UnauthorizedException('Wrong email or password');

    const admin = await this.prisma.admin.platformAdmin.findUnique({ where: { email } });
    if (admin) {
      if (!(await bcrypt.compare(dto.password, admin.passwordHash))) throw wrong;
      return { token: await this.sign({ sub: admin.id, kind: 'platform' }) };
    }

    const user = await this.prisma.admin.user.findUnique({ where: { email }, include: { company: true } });
    if (!user || !(await bcrypt.compare(dto.password, user.passwordHash))) throw wrong;
    if (user.status !== 'ACTIVE') throw new UnauthorizedException('Your account is deactivated. Contact your admin.');
    if (user.company.status !== 'ACTIVE') throw new UnauthorizedException('Your company account is suspended. Contact support.');

    await this.prisma.admin.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    return { token: await this.sign({ sub: user.id, kind: 'user', companyId: user.companyId }) };
  }

  @AnyAccount()
  @Get('me')
  async me(@Auth() auth: AuthContext) {
    const base = { kind: auth.kind, id: auth.id, name: auth.name, email: auth.email };
    if (auth.kind === 'platform') return base;
    const company = await this.prisma.tenant(auth.companyId, (tx) =>
      tx.company.findUniqueOrThrow({ where: { id: auth.companyId }, select: { id: true, name: true, code: true } }),
    );
    return { ...base, company, permissions: [...auth.permissions], modules: auth.modules };
  }

  @AnyAccount()
  @Post('change-password')
  async changePassword(@Auth() auth: AuthContext, @Body() dto: ChangePasswordDto) {
    const table = auth.kind === 'platform' ? this.prisma.admin.platformAdmin : this.prisma.admin.user;
    const row = await (table as any).findUnique({ where: { id: auth.id } });
    if (!(await bcrypt.compare(dto.currentPassword, row.passwordHash))) throw new BadRequestException('Current password is wrong');
    await (table as any).update({ where: { id: auth.id }, data: { passwordHash: await bcrypt.hash(dto.newPassword, 10) } });
    return { ok: true };
  }

  private sign(p: TokenPayload) {
    return this.jwt.signAsync(p, { expiresIn: '7d' });
  }
}
