import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsOptional, IsUUID } from 'class-validator';
import { Auth, AuthContext } from '../common/auth';
import { PrismaService } from '../prisma/prisma.service';

class ReadDto {
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('4', { each: true }) ids?: string[]; // none = all
}

/** Each person's own notifications (the bell). */
@Controller('notifications')
export class NotificationsController {
  constructor(private prisma: PrismaService) {}

  @Get()
  list(@Auth() auth: AuthContext, @Query('unread') unread?: string, @Query('before') before?: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const where = { userId: auth.id, ...(unread === '1' && { readAt: null }), ...(before && !isNaN(Date.parse(before)) && { createdAt: { lt: new Date(before) } }) };
      const [items, unreadCount] = await Promise.all([
        tx.notification.findMany({ where, orderBy: { createdAt: 'desc' }, take: 50 }),
        tx.notification.count({ where: { userId: auth.id, readAt: null } }),
      ]);
      return { items, unread: unreadCount };
    });
  }

  @Get('count')
  count(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => ({ unread: await tx.notification.count({ where: { userId: auth.id, readAt: null } }) }));
  }

  @Post('read')
  read(@Auth() auth: AuthContext, @Body() dto: ReadDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const r = await tx.notification.updateMany({
        where: { userId: auth.id, readAt: null, ...(dto.ids?.length && { id: { in: dto.ids } }) },
        data: { readAt: new Date() },
      });
      return { updated: r.count };
    });
  }
}
