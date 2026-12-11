import { BadRequestException, Body, Controller, Delete, Get, HttpCode, HttpStatus, Module, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

type Status = 'todo' | 'doing' | 'done';
type Rating = 'alta' | 'media' | 'baja';
type Card = { id: string; title: string; opportunity: string; disadvantage: string; requirements: string; budget: string; rating: Rating; status: Status };

const cards: Card[] = [
  { id: randomUUID(), title: 'Expandir a nuevos mercados', opportunity: 'Llegar a segmentos que hoy no encuentran una solución cercana.', disadvantage: 'Un competidor establecido podría responder con precios agresivos.', requirements: 'Validar demanda en el nuevo segmento.', budget: '', rating: 'alta', status: 'todo' },
  { id: randomUUID(), title: 'Fortalecer el canal digital', opportunity: 'Mejorar el alcance y generar conversaciones comerciales todo el día.', disadvantage: 'La inversión inicial puede tardar en traducirse en ventas.', requirements: '', budget: 'Por definir', rating: 'media', status: 'doing' },
  { id: randomUUID(), title: 'Programa de recomendación', opportunity: 'Convertir clientes satisfechos en una fuente constante de prospectos.', disadvantage: 'Una experiencia inconsistente puede afectar la confianza.', requirements: '', budget: '', rating: 'baja', status: 'done' },
];

function optionalText(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new BadRequestException('Los campos adicionales deben ser texto.');
  return value.trim();
}

@Controller('cards')
class CardsController {
  @Get() all() { return cards; }

  @Post() create(@Body() body: any) {
    if (typeof body?.title !== 'string' || !body.title.trim()) throw new BadRequestException('El título es obligatorio.');
    if (body.rating !== undefined && !['alta', 'media', 'baja'].includes(body.rating)) throw new BadRequestException('Valoración inválida');
    const card: Card = {
      id: randomUUID(), title: body.title.trim(), opportunity: optionalText(body.opportunity),
      disadvantage: optionalText(body.disadvantage), requirements: optionalText(body.requirements), budget: optionalText(body.budget),
      rating: body.rating || 'media', status: 'todo',
    };
    cards.push(card);
    return card;
  }

  @Patch(':id') update(@Param('id') id: string, @Body() body: any) {
    const card = cards.find(c => c.id === id);
    if (!card) throw new NotFoundException('Tarjeta no encontrada');
    if (body.status !== undefined) {
      if (!['todo', 'doing', 'done'].includes(body.status)) throw new BadRequestException('Estado inválido');
      card.status = body.status;
    }
    if (body.rating !== undefined) {
      if (!['alta', 'media', 'baja'].includes(body.rating)) throw new BadRequestException('Valoración inválida');
      card.rating = body.rating;
    }
    if (body.title !== undefined) {
      if (typeof body.title !== 'string' || !body.title.trim()) throw new BadRequestException('El título es obligatorio.');
      card.title = body.title.trim();
    }
    for (const key of ['opportunity', 'disadvantage', 'requirements', 'budget'] as const) {
      if (body[key] !== undefined) card[key] = optionalText(body[key]);
    }
    return card;
  }

  @Delete(':id') @HttpCode(HttpStatus.NO_CONTENT) remove(@Param('id') id: string) {
    const index = cards.findIndex(c => c.id === id);
    if (index < 0) throw new NotFoundException('Tarjeta no encontrada');
    cards.splice(index, 1);
  }
}

@Module({ controllers: [CardsController] }) export class AppModule {}
