import { ArgumentsHost, Catch, ConflictException, ExceptionFilter, HttpException, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Response } from 'express';

/** Turns database errors into clear messages instead of "500 Internal Server Error". */
@Catch()
export class ErrorsFilter implements ExceptionFilter {
  private log = new Logger('Error');

  catch(err: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    let http: HttpException;

    if (err instanceof HttpException) {
      http = err;
    } else if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const field = (err.meta?.target as string[] | undefined)?.filter((f) => f !== 'company_id').join(', ');
      http = new ConflictException(`${field || 'This value'} is already in use`);
    } else if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') {
      http = new NotFoundException('Not found');
    } else {
      this.log.error(err);
      res.status(500).json({ statusCode: 500, message: 'Something went wrong' });
      return;
    }
    const body = http.getResponse();
    res.status(http.getStatus()).json(typeof body === 'string' ? { statusCode: http.getStatus(), message: body } : body);
  }
}
