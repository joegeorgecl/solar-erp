import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth/auth.controller';
import { DocsController } from './docs/docs.controller';
import { DeliveryController } from './inventory/delivery.controller';
import { TeamController } from './ops/team.controller';
import { AuthGuard } from './common/auth';
import { CompanyController } from './company/company.controller';
import { RegionsController, TeamsController } from './company/org.controller';
import { RolesController } from './company/roles.controller';
import { UsersController } from './company/users.controller';
import { PlatformController } from './platform/platform.controller';
import { PrismaModule } from './prisma/prisma.service';
import { LeadsController } from './sales/leads.controller';
import { OrdersController } from './sales/orders.controller';
import { PerformanceController } from './sales/performance.controller';
import { IncentivesController, TargetsController } from './sales/targets.controller';
import { NotificationsController } from './company/notifications.controller';
import { SalesSettingsController } from './sales/sales-settings.controller';
import { FormsController } from './forms/forms.controller';
import { WorkOrdersController } from './ops/work-orders.controller';
import { KitsController } from './inventory/kits.controller';
import { SerialsController } from './inventory/serials.controller';
import { TasksController } from './company/tasks.controller';
import { NumberingController } from './company/numbering.controller';
import { CustomFieldsController } from './sales/custom-fields';
import { PriceBooksController, ProductsController } from './sales/products.controller';
import { ApprovalsController, QuotesController } from './sales/quotes.controller';
import { VisitsController } from './sales/visits.controller';
import { AttendanceController } from './company/attendance.controller';
import { FilesController } from './common/files.controller';
import { ProjectsController } from './ops/projects.controller';
import { TemplatesController } from './ops/templates.controller';
import { MoneyController } from './ops/money.controller';
import { OpsReportsController } from './ops/ops-reports.controller';
import { ItemsController } from './inventory/items.controller';
import { StockController } from './inventory/stock.controller';
import { ReceiptsController } from './inventory/receipts.controller';
import { PoController } from './inventory/po.controller';
import { MaterialsController } from './inventory/materials.controller';
import { AmcController } from './amc/amc.controller';
import { TicketsController } from './amc/tickets.controller';
import { AttendanceHrController } from './hr/attendance-hr.controller';
import { EmployeesController } from './hr/employees.controller';
import { WhatsappController } from './whatsapp/whatsapp.controller';
import { WhatsappWebhookController } from './whatsapp/webhook.controller';
import { WaSender } from './whatsapp/wa-sender';

@Module({
  imports: [
    PrismaModule,
    JwtModule.register({ global: true, secret: process.env.JWT_SECRET }),
  ],
  controllers: [AuthController, PlatformController, CompanyController, UsersController, RolesController, TeamsController, RegionsController, SalesSettingsController, LeadsController, TasksController, NumberingController, CustomFieldsController, ProductsController, PriceBooksController, QuotesController, ApprovalsController, OrdersController, PerformanceController, TargetsController, IncentivesController, VisitsController, AttendanceController, FilesController, NotificationsController, ProjectsController, TemplatesController, MoneyController, OpsReportsController, ItemsController, StockController, ReceiptsController, PoController, MaterialsController, AmcController, TicketsController, AttendanceHrController, EmployeesController, FormsController, WorkOrdersController, KitsController, SerialsController, DocsController, DeliveryController, TeamController, WhatsappController, WhatsappWebhookController],
  providers: [{ provide: APP_GUARD, useClass: AuthGuard }, WaSender], // every route needs login unless marked @Public()
})
export class AppModule {}
