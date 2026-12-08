import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { mkdir, readFile, writeFile } from 'fs/promises';
import * as path from 'path';
import { randomUUID } from 'crypto';

export const MAX_RUNNER_FILE = 5 * 1024 * 1024;

const TYPES = [
  { ext: 'pdf', mime: 'application/pdf', magic: [0x25, 0x50, 0x44, 0x46] },
  { ext: 'jpg', mime: 'image/jpeg', magic: [0xff, 0xd8, 0xff] },
  { ext: 'png', mime: 'image/png', magic: [0x89, 0x50, 0x4e, 0x47] },
];

/** PDF, JPG or PNG of 5 MB at most, recognised from its first bytes (not from its name) */
export function fileKind(buffer: Buffer) {
  if (!buffer?.length) throw new BadRequestException('Fichier vide');
  if (buffer.length > MAX_RUNNER_FILE) throw new BadRequestException('Fichier trop lourd : 5 Mo au plus');
  const kind = TYPES.find((t) => t.magic.every((b, i) => buffer[i] === b));
  if (!kind) throw new BadRequestException('Format refusé : PDF, JPG ou PNG');
  return kind;
}

/**
 * Runners' private files (medical certificates, deferral proofs, files asked by the organizer):
 * in S3 when it is configured, otherwise in /app/private, a volume never served. They are only
 * read back through the authenticated routes, never by a public URL.
 */
@Injectable()
export class PrivateFilesService {
  private readonly logger = new Logger(PrivateFilesService.name);
  private readonly s3: S3Client | null;
  private readonly bucket: string;
  private readonly dir = path.join(process.cwd(), 'private');

  constructor(config: ConfigService) {
    const key = config.get<string>('aws.accessKeyId') ?? '';
    const secret = config.get<string>('aws.secretAccessKey') ?? '';
    this.bucket = config.get<string>('aws.bucketName') ?? '';
    const real = (v: string) => !!v && !v.startsWith('your-') && v !== 'undefined' && v !== 'null';
    this.s3 = real(key) && real(secret) && real(this.bucket)
      ? new S3Client({ region: config.get<string>('aws.region') || 'us-east-1', credentials: { accessKeyId: key, secretAccessKey: secret } })
      : null;
  }

  /** Stores a checked file under race-files/<eventId>/<participantId>/; returns its key */
  async save(buffer: Buffer, eventId: string, participantId: string, purpose: string): Promise<string> {
    const kind = fileKind(buffer);
    const key = `race-files/${eventId}/${participantId}/${purpose}-${randomUUID()}.${kind.ext}`;
    if (this.s3) {
      await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: buffer, ContentType: kind.mime, ServerSideEncryption: 'AES256' }));
    } else {
      const file = path.join(this.dir, key);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, buffer, { mode: 0o600 });
    }
    return key;
  }

  async read(key: string): Promise<{ buffer: Buffer; mime: string }> {
    if (!/^race-files\/[\w-]+\/[\w-]+\/[\w:-]+\.(pdf|jpg|png)$/.test(key)) throw new NotFoundException('Fichier introuvable');
    const mime = TYPES.find((t) => key.endsWith(`.${t.ext}`))!.mime;
    try {
      if (this.s3) {
        const res = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
        return { buffer: Buffer.from(await res.Body!.transformToByteArray()), mime };
      }
      return { buffer: await readFile(path.join(this.dir, key)), mime };
    } catch (err) {
      this.logger.warn(`Runner file ${key} unreadable: ${(err as Error).message}`);
      throw new NotFoundException('Fichier introuvable');
    }
  }
}
