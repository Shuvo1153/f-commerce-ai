import { BadRequestException, Injectable, InternalServerErrorException } from "@nestjs/common";
import { randomUUID } from "crypto";
import { mkdir, unlink, writeFile } from "fs/promises";
import { join } from "path";

export type UploadedImage = { buffer: Buffer; mimetype: string };
export type StoredImage = { path?: string; storagePath?: string; url: string };

const uploadsDirectory = join(__dirname, "..", "..", "..", "uploads");
const imageTypes = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
} as const;

@Injectable()
export class ImageStorageService {
  async saveImage(file: UploadedImage, localRoute: string, folder?: string): Promise<StoredImage> {
    let extension: keyof typeof imageTypes;
    if (file.buffer.length >= 3 && file.buffer[0] === 0xff && file.buffer[1] === 0xd8 && file.buffer[2] === 0xff) {
      extension = "jpg";
    } else if (file.buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
      extension = "png";
    } else if (file.buffer.length >= 12 &&
        file.buffer.toString("ascii", 0, 4) === "RIFF" &&
        file.buffer.toString("ascii", 8, 12) === "WEBP") {
      extension = "webp";
    } else {
      throw new BadRequestException("The uploaded file is not a valid JPEG, PNG, or WebP image.");
    }

    const contentType = imageTypes[extension];
    if (file.mimetype !== contentType) {
      throw new BadRequestException("The uploaded image type does not match its file contents.");
    }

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
