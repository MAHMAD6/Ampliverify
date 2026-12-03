import { BadRequestException, Controller, HttpCode, Post, Req } from '@nestjs/common';
import { Request } from 'express';
import { Public } from '../common/decorators/public.decorator';
import { SesFeedbackService } from './ses-feedback.service';

const MAX_BYTES = 256 * 1024;

/** Reads the request body as text (SNS posts JSON with content-type text/plain). */
async function readText(req: Request) {
  if (typeof req.body === 'string') return req.body;
  if (req.body && typeof req.body === 'object' && Object.keys(req.body as object).length) return JSON.stringify(req.body);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    size += b.length;
    if (size > MAX_BYTES) throw new BadRequestException({ code: 'PAYLOAD_TOO_LARGE', message: 'Message too large.' });
    chunks.push(b);
  }
  return Buffer.concat(chunks).toString('utf8');
}

@Controller('webhooks')
export class SesFeedbackController {
  constructor(private readonly feedback: SesFeedbackService) {}

  /** Amazon SNS → SES bounces, complaints and deliveries (signature-verified). */
  @Public()
  @Post('ses')
  @HttpCode(200)
  async ses(@Req() req: Request) {
    return this.feedback.receive(await readText(req));
  }
}
