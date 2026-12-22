import { Global, Injectable, Module, OnModuleDestroy } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

export type Tx = Prisma.TransactionClient;

/**
 * Two database connections:
 *  - `admin`: owner role. Bypasses row-level security. Only for login lookup and the platform (owner) panel.
 *  - `app`:   crm_app role. Row-level security applies. Everything a company user does goes through `tenant()`.
 */
@Injectable()
export class PrismaService implements OnModuleDestroy {
  readonly admin = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
  private readonly app = new PrismaClient({ datasourceUrl: process.env.APP_DATABASE_URL });

  /** Run `fn` inside a transaction where the database only shows rows of `companyId`. */
  tenant<T>(companyId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.app.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.company_id', ${companyId}, true)`;
      return fn(tx);
    });
  }

  async onModuleDestroy() {
    await Promise.all([this.admin.$disconnect(), this.app.$disconnect()]);
  }
}

@Global()
@Module({ providers: [PrismaService], exports: [PrismaService] })
export class PrismaModule {}
