import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './module';
async function bootstrap(){const app=await NestFactory.create(AppModule);app.enableCors({origin:process.env.BFF_ORIGIN||'http://localhost:3001',credentials:true});await app.listen(Number(process.env.API_PORT)||3000,process.env.BIND_HOST||'127.0.0.1');}
bootstrap();
