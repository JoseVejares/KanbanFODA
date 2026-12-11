import 'dotenv/config';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { json, urlencoded } from 'express';
import { AppModule } from './module';
async function bootstrap(){const app=await NestFactory.create(AppModule,{bodyParser:false});const trustedProxies=process.env.TRUST_PROXY?.split(',').map(value=>value.trim()).filter(Boolean);if(trustedProxies?.length)app.getHttpAdapter().getInstance().set('trust proxy',trustedProxies);app.use(json({limit:'10kb'}));app.use(urlencoded({limit:'10kb',extended:false}));app.use(cookieParser());app.use(helmet({hsts:process.env.NODE_ENV==='production'?undefined:false}));app.use((_req,res,next)=>{res.setHeader('Cache-Control','no-store');next()});app.enableCors({origin:process.env.FRONTEND_ORIGIN||'http://localhost:5173',credentials:true,methods:['GET','POST','PATCH','DELETE','OPTIONS'],allowedHeaders:['Content-Type','X-FODA-Request']});await app.listen(Number(process.env.BFF_PORT)||3001,process.env.BIND_HOST||'127.0.0.1');}
bootstrap();
