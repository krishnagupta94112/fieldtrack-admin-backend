import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';

export interface StoredFileResult {
  filename: string;
  publicUrl: string;
  mimeType: string;
  sizeBytes: number;
}

export interface StorageProvider {
  getUploadDir(): string;
  resolveSafeFilePath(filename: string): string | null;
  saveBuffer(
    buffer: Buffer,
    originalName: string,
    mimeType: string,
    prefix?: string
  ): Promise<StoredFileResult>;
  saveCsvReport(csvText: string, prefix: string): Promise<StoredFileResult>;
}

const ALLOWED_IMAGE_MIME_MAP: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

const ALLOWED_ATTACHMENT_MIME_MAP: Record<string, string> = {
  ...ALLOWED_IMAGE_MIME_MAP,
  'application/pdf': '.pdf',
};

export class LocalDiskStorageProvider implements StorageProvider {
  private readonly baseDir: string;

  constructor(dirName = process.env.UPLOAD_DIR || 'uploads') {
    this.baseDir = path.resolve(process.cwd(), dirName);
    if (!fs.existsSync(this.baseDir)) {
      fs.mkdirSync(this.baseDir, { recursive: true });
    }
  }

  public getUploadDir(): string {
    return this.baseDir;
  }

  public resolveSafeFilePath(filename: string): string | null {
    const sanitized = path.basename(filename);
    if (!sanitized || sanitized.includes('..') || sanitized.startsWith('.')) {
      return null;
    }
    const resolved = path.resolve(this.baseDir, sanitized);
    if (!resolved.startsWith(this.baseDir + path.sep)) {
      return null;
    }
    return resolved;
  }

  public async saveBuffer(
    buffer: Buffer,
    _originalName: string,
    mimeType: string,
    prefix = 'visit'
  ): Promise<StoredFileResult> {
    const ext = ALLOWED_ATTACHMENT_MIME_MAP[mimeType.toLowerCase()];
    if (!ext) {
      throw new Error('Unsupported file type. Only JPEG, PNG, WebP images and PDF files are allowed.');
    }
    const safePrefix = prefix.replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'file';
    const filename = `${safePrefix}-${Date.now()}-${crypto.randomBytes(8).toString('hex')}${ext}`;
    const destPath = this.resolveSafeFilePath(filename);
    if (!destPath) {
      throw new Error('Invalid destination path.');
    }
    fs.writeFileSync(destPath, buffer);
    return {
      filename,
      publicUrl: `/uploads/${filename}`,
      mimeType,
      sizeBytes: buffer.length,
    };
  }

  public async saveCsvReport(csvText: string, prefix: string): Promise<StoredFileResult> {
    const safePrefix = prefix.replace(/[^a-z0-9_-]/gi, '').slice(0, 32) || 'report';
    const filename = `${safePrefix}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.csv`;
    const destPath = this.resolveSafeFilePath(filename);
    if (!destPath) {
      throw new Error('Invalid destination path.');
    }
    const buffer = Buffer.from(csvText, 'utf-8');
    fs.writeFileSync(destPath, buffer);
    return {
      filename,
      publicUrl: `/uploads/${filename}`,
      mimeType: 'text/csv',
      sizeBytes: buffer.length,
    };
  }
}

export const storageProvider = new LocalDiskStorageProvider();

export const MAX_UPLOAD_MB = Math.max(1, Number(process.env.MAX_UPLOAD_MB || 5));
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;

export const photoUploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_IMAGE_MIME_MAP[file.mimetype.toLowerCase()]) {
      cb(null, true);
    } else {
      cb(new Error(`Only JPEG, PNG, and WebP images are permitted (max ${MAX_UPLOAD_MB}MB).`));
    }
  },
});

export const attachmentUploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_ATTACHMENT_MIME_MAP[file.mimetype.toLowerCase()]) {
      cb(null, true);
    } else {
      cb(
        new Error(
          `Only JPEG, PNG, WebP images and PDF attachments are permitted (max ${MAX_UPLOAD_MB}MB).`
        )
      );
    }
  },
});

export const formFilesUploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 8,
  },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_ATTACHMENT_MIME_MAP[file.mimetype.toLowerCase()]) {
      cb(null, true);
    } else {
      cb(
        new Error(
          `Only JPEG, PNG, WebP images and PDF files are permitted (max ${MAX_UPLOAD_MB}MB).`
        )
      );
    }
  },
});
