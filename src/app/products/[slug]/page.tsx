import React from "react";
import { notFound } from "next/navigation";
import { PRODUCTS_DATA } from "@/lib/marketing-data";
import { ProductDetailView } from "@/components/marketing/product-detail-view";

export default async function ProductSlugPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const product = PRODUCTS_DATA[slug];
  if (!product) {
    notFound();
  }
  return <ProductDetailView product={product} />;
}
