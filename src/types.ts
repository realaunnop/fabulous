export type SessionView = {
  _id: string;
  status: string;
  heightCm: number;
  weightKg: number;
  size: string;
  shopFor: string;
  note?: string;
  styleRead?: string;
  lesson?: string;
  faceShape?: string;
  hair?: string;
  coloring?: string;
  build?: string;
  error?: string;
  snapshotUrl?: string | null;
  stillId?: string;
  stillUrl?: string | null;
  selectedProductId?: string;
};

export type TraceEvent = {
  _id: string;
  kind: string;
  message: string;
  createdAt: number;
};

export type ProductView = {
  _id: string;
  title: string;
  url: string;
  shop: string;
  price?: string;
  imageUrl?: string;
  storedImageUrl?: string | null;
  generatedImageUrl?: string | null;
  garmentStatus?: string;
  fitStatus?: string;
  fittedImageUrl?: string | null;
  fitStillId?: string;
  reason?: string;
  lesson?: string;
  rank?: number;
};

export function garmentSrc(product: ProductView | undefined): string | null {
  if (!product) return null;
  return product.generatedImageUrl || null;
}
