import { z } from "zod";

/**
 * Zod validation cho 5 cột vị trí buổi ghi âm (P1 Phase 1.1 — Geo-Voice Note):
 * - geo_lat: -90..90
 * - geo_lng: -180..180
 * - geo_accuracy_m: >= 0
 * - geo_captured_at: chuỗi ISO 8601 hợp lệ (có múi giờ / Z)
 * - geo_label: tối đa 120 ký tự
 */
export const geoFieldsShape = {
  geo_lat: z.number().finite().min(-90).max(90).nullable().optional(),
  geo_lng: z.number().finite().min(-180).max(180).nullable().optional(),
  geo_accuracy_m: z.number().finite().min(0).nullable().optional(),
  geo_captured_at: z
    .string()
    .refine((v) => !Number.isNaN(Date.parse(v)), { message: "invalid_geo_captured_at" })
    .nullable()
    .optional(),
  geo_label: z.string().max(120).nullable().optional(),
};

export const geoPatchSchema = z.object(geoFieldsShape).strict();
export type GeoPatch = z.infer<typeof geoPatchSchema>;
