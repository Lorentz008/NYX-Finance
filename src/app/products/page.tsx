import React from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { PublicNavbar } from "@/components/layout/public-navbar";
import { PublicFooter } from "@/components/layout/public-footer";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PRODUCTS_DATA } from "@/lib/marketing-data";

export default function ProductsIndexPage() {
  const products = Object.values(PRODUCTS_DATA);
  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#172033]">
      <PublicNavbar />
      <main className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="max-w-2xl">
          <span className="text-xs font-semibold uppercase tracking-wider text-[#635BFF]">
            NYX Product Suite
          </span>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
            Modular financial infrastructure.
          </h1>
          <p className="mt-3 text-sm text-[#64748B]">
            Explore each NYX module designed for unified payment acceptance, recurring revenue, disbursements, and multi-tenant control.
          </p>
        </div>

        <div className="mt-10 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
          {products.map((p) => (
            <Card key={p.slug} className="flex flex-col justify-between">
              <CardContent className="flex h-full flex-col justify-between p-6">
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#635BFF]">
                    {p.eyebrow}
                  </div>
                  <h2 className="mt-2 text-lg font-semibold text-[#172033]">{p.title}</h2>
                  <p className="mt-2 text-xs leading-relaxed text-[#64748B]">{p.description}</p>
                </div>
                <Button asChild variant="secondary" size="sm" className="mt-6 w-fit">
                  <Link href={`/products/${p.slug}`}>
                    Explore {p.title.replace("NYX ", "")} <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
