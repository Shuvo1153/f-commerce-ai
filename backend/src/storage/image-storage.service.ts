import { BadRequestException, Injectable, InternalServerErrorException } from "@nestjs/common";
import { randomUUID } from "crypto";
import { mkdir, readFile, unlink, writeFile } from "fs/promises";
import { join } from "path";

export type UploadedImage = { buffer: Buffer; mimetype: string };
export type StoredImage = { path?: string; storagePath?: string; url: string };

const uploadsDirectory = join(__dirname, "..", "..", "..", "uploads");
const maxVisionProductImageSize = 4 * 1024 * 1024;
const localProductImagePrefix = "/api/v1/seller/product-images/";

export function detectImageMimeType(buffer: Buffer): string | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "image/png";
  }
  if (buffer.length >= 12 &&
      buffer.toString("ascii", 0, 4) === "RIFF" &&
      buffer.toString("ascii", 8, 12) === "WEBP") {
    return "image/webp";
  }
  return null;
}

export function validateUploadedImage(file: UploadedImage): string {
  const contentType = detectImageMimeType(file.buffer);
  if (!contentType) {
    throw new BadRequestException("The uploaded file is not a valid JPEG, PNG, or WebP image.");
  }
  if (file.mimetype !== contentType) {
    throw new BadRequestException("The uploaded image type does not match its file contents.");
  }
  return contentType;
}

@Injectable()
export class ImageStorageService {
  async saveImage(file: UploadedImage, localRoute: string, folder?: string): Promise<StoredImage> {
    const contentType = validateUploadedImage(file);
    const extension = contentType === "image/jpeg" ? "jpg" : contentType === "image/png" ? "png" : "webp";

    const filename = `${randomUUID()}.${extension}`;
    const storage = this.getSupabaseStorageConfig();
    if (storage) {
      const objectName = folder ? `${folder}/${filename}` : filename;
      const objectPath = `${encodeURIComponent(storage.bucket)}/${objectName}`;
      const response = await fetch(`${storage.url}/storage/v1/object/${objectPath}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${storage.serviceRoleKey}`,
          apikey: storage.serviceRoleKey,
          "Content-Type": contentType,
          "x-upsert": "false",
        },
        body: new Uint8Array(file.buffer),
      });
      if (!response.ok) {
        throw new InternalServerErrorException(
          `Supabase Storage could not save the image (HTTP ${response.status}).`,
        );
      }
      return {
        storagePath: objectPath,
        url: `${storage.url}/storage/v1/object/public/${objectPath}`,
      };
    }

    const path = join(uploadsDirectory, filename);
    await mkdir(uploadsDirectory, { recursive: true });
    await writeFile(path, file.buffer, { flag: "wx" });
    return { path, url: `${localRoute}/${filename}` };
  }

  async removeImage(image: StoredImage) {
    if (image.path) {
      try {
        await unlink(image.path);
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
      }
    }
    if (image.storagePath) await this.removeStorageObject(image.storagePath);
  }

  async removeImageByUrl(url: string, localRoute: string, folder: string) {
    const localPrefix = `${localRoute}/`;
    if (url.startsWith(localPrefix)) {
      const filename = url.slice(localPrefix.length);
      if (/^[0-9a-f-]{36}\.(jpg|png|webp)$/.test(filename)) {
        await this.removeImage({ path: this.getLocalImagePath(filename), url });
      }
      return;
    }

    const storage = this.getSupabaseStorageConfig();
    if (!storage) return;
    const storagePrefix = `${storage.url}/storage/v1/object/public/${encodeURIComponent(storage.bucket)}/${folder}/`;
    const publicUrl = url.split("?")[0];
    if (!publicUrl.startsWith(storagePrefix)) return;
    const imageName = publicUrl.slice(storagePrefix.length);
    if (!/^[0-9a-f-]{36}\.(jpg|png|webp)$/.test(imageName)) return;
    await this.removeStorageObject(`${encodeURIComponent(storage.bucket)}/${folder}/${imageName}`);
  }

  getLocalImagePath(filename: string) {
    return join(uploadsDirectory, filename);
  }

  async getVisionImageUrl(imageUrl: string): Promise<string | null> {
    let localPath = imageUrl;
    if (!localPath.startsWith(localProductImagePrefix)) {
      const backendOrigin = process.env.PUBLIC_BACKEND_URL?.trim();
      if (!backendOrigin) return this.getSupabaseVisionImageUrl(imageUrl);
      try {
        const image = new URL(imageUrl);
        const backend = new URL(backendOrigin);
        if (image.origin !== backend.origin) return this.getSupabaseVisionImageUrl(imageUrl);
        localPath = image.pathname;
      } catch {
        return this.getSupabaseVisionImageUrl(imageUrl);
      }
    }

    if (!localPath.startsWith(localProductImagePrefix)) {
      return this.getSupabaseVisionImageUrl(imageUrl);
    }
    const filename = localPath.slice(localProductImagePrefix.length);
    if (!/^[0-9a-f-]{36}\.(jpg|png|webp)$/.test(filename)) return null;

    let buffer: Buffer;
    try {
      buffer = await readFile(this.getLocalImagePath(filename));
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
      throw error;
    }
    if (buffer.length > maxVisionProductImageSize) return null;
    const contentType = detectImageMimeType(buffer);
    if (!contentType) return null;
    return `data:${contentType};base64,${buffer.toString("base64")}`;
  }

  private getSupabaseVisionImageUrl(imageUrl: string): string | null {
    const storage = this.getSupabaseStorageConfig();
    if (!storage) return null;
    try {
      const image = new URL(imageUrl);
      const storageUrl = new URL(storage.url);
      const publicPath = `/storage/v1/object/public/${encodeURIComponent(storage.bucket)}/`;
      const objectName = image.pathname.slice(publicPath.length);
      if (image.origin !== storageUrl.origin || !image.pathname.startsWith(publicPath) ||
          !/^[0-9a-f-]{36}\.(jpg|png|webp)$/.test(objectName) ||
          image.username || image.password) {
        return null;
      }
      return imageUrl;
    } catch {
      return null;
    }
  }

  private getSupabaseStorageConfig() {
    const url = process.env.SUPABASE_URL?.replace(/\/+$/, "");
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url && !serviceRoleKey) return null;
    if (!url || !serviceRoleKey) {
      throw new InternalServerErrorException("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must both be configured.");
    }
    return {
      url,
      serviceRoleKey,
      bucket: process.env.SUPABASE_STORAGE_BUCKET || "product-images",
    };
  }

  private async removeStorageObject(storagePath: string) {
    const storage = this.getSupabaseStorageConfig();
    if (!storage) {
      throw new InternalServerErrorException("Supabase Storage configuration is required to remove the image.");
    }
    const [bucket, ...pathParts] = storagePath.split("/");
    const response = await fetch(`${storage.url}/storage/v1/object/${encodeURIComponent(bucket)}`, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${storage.serviceRoleKey}`,
        apikey: storage.serviceRoleKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ prefixes: [pathParts.join("/")] }),
    });
    if (!response.ok) {
      throw new InternalServerErrorException(
        `Supabase Storage could not remove the image (HTTP ${response.status}).`,
      );
    }
  }
}
