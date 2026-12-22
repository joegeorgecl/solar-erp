import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import { ALL_PERMISSION_KEYS } from './permissions';

export interface TokenPayload {
  sub: string;
  kind: 'user' | 'platform';
  companyId?: string;
}

/** Who is calling. Loaded fresh on every request so a deactivation or plan change applies at once. */
export interface AuthContext {
  kind: 'user' | 'platform';
  id: string;
  name: string;
  email: string;
  companyId: string; // '' for platform admins
  timezone: string; // the company's IANA time zone
  permissions: Set<string>;
  modules: string[];
}

const IS_PUBLIC = 'isPublic';
const PERMS = 'permissions';
const PLATFORM = 'platformOnly';
const ANY = 'anyAccount';
const MODULE = 'module';

/** No login needed. */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** Caller needs at least one of these permissions. */
export const RequirePermissions = (...keys: string[]) => SetMetadata(PERMS, keys);
/** Only the software owner's platform admins. */
export const PlatformOnly = () => SetMetadata(PLATFORM, true);
/** Both platform admins and company users (e.g. 'who am I', change password). */
export const AnyAccount = () => SetMetadata(ANY, true);
/** The company's plan must include this module (e.g. 'sales'). */
export const RequireModule = (key: string) => SetMetadata(MODULE, key);

export const Auth = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthContext => {
  return ctx.switchToHttp().getRequest().auth;
});

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private jwt: JwtService,
    private prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException('Please log in');

    let payload: TokenPayload;
    try {
      payload = await this.jwt.verifyAsync<TokenPayload>(header.slice(7));
    } catch {
      throw new UnauthorizedException('Session expired, please log in again');
    }

    req.auth = await this.load(payload);

    const any = this.reflector.getAllAndOverride<boolean>(ANY, targets);
    const platformOnly = this.reflector.getAllAndOverride<boolean>(PLATFORM, targets);
    if (platformOnly && req.auth.kind !== 'platform') throw new ForbiddenException('Platform admins only');
    if (!any && !platformOnly && req.auth.kind === 'platform') throw new ForbiddenException('This area is for company users');

    const mod = this.reflector.getAllAndOverride<string>(MODULE, targets);
    if (mod && !req.auth.modules.includes(mod)) throw new ForbiddenException('This module is not on your plan');

    const needed = this.reflector.getAllAndOverride<string[]>(PERMS, targets);
    if (needed?.length && !needed.some((k) => req.auth.permissions.has(k))) {
      throw new ForbiddenException('You do not have permission to do this');
    }
    return true;
  }

  private async load(p: TokenPayload): Promise<AuthContext> {
    if (p.kind === 'platform') {
      const a = await this.prisma.admin.platformAdmin.findUnique({ where: { id: p.sub } });
      if (!a) throw new UnauthorizedException();
      return { kind: 'platform', id: a.id, name: a.name, email: a.email, companyId: '', timezone: 'UTC', permissions: new Set(), modules: [] };
    }
    const u = await this.prisma.admin.user.findUnique({
      where: { id: p.sub },
      include: { company: { include: { plan: true } }, roles: { include: { role: true } } },
    });
    if (!u || u.status !== 'ACTIVE') throw new UnauthorizedException('Your account is deactivated');
    if (u.company.status !== 'ACTIVE') throw new UnauthorizedException('Your company account is suspended. Contact support.');
    // The built-in Admin role always has every permission, including ones added in later versions.
    const isAdmin = u.roles.some((r) => r.role.isSystem);
    const permissions = new Set(isAdmin ? ALL_PERMISSION_KEYS : u.roles.flatMap((r) => r.role.permissions));
    return {
      kind: 'user',
      id: u.id,
      name: u.name,
      email: u.email,
      companyId: u.companyId,
      timezone: u.company.timezone,
      permissions,
      modules: u.company.plan.modules,
    };
  }
}
