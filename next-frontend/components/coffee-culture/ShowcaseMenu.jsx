"use client";

import { useEffect, useMemo, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Coffee, QrCode, AlertCircle, Loader2, Leaf } from "lucide-react";
import { apiFetch, getApiBaseUrl } from "../../lib/api";
import { getShowcaseCafeId } from "../../lib/showcaseCafe";
import { useMounted } from "../../lib/useMounted";
import { MenuCard } from "../menu/MenuCard";

const FALLBACK_ITEMS = [
  {
    _id: "demo-1",
    name: "Classic Frappe",
    description: "Rich espresso blended with chilled milk and crushed ice.",
    price: 99,
    category: "Sweet Caffeine",
    type: "veg",
    volume: "350 ml",
    image: "",
  },
  {
    _id: "demo-2",
    name: "Choco Rush",
    description: "Thick chocolate mocha with espresso, cocoa dust, and velvet foam.",
    price: 129,
    category: "Sweet Caffeine",
    type: "veg",
    volume: "350 ml",
    image: "",
  },
  {
    _id: "demo-3",
    name: "Orange City Cold Brew",
    description: "Slow-steeped cold brew with a zesty citrus orange twist.",
    price: 159,
    category: "Cold Brew Bar",
    type: "veg",
    volume: "300 ml",
    image: "",
  },
  {
    _id: "demo-4",
    name: "Tropical Cold Brew",
    description: "Crisp cold brew infused with tropical passion fruit notes.",
    price: 179,
    category: "Cold Brew Bar",
    type: "veg",
    volume: "300 ml",
    image: "",
  },
  {
    _id: "demo-5",
    name: "House Espresso",
    description: "Bold dark roast with crema, hints of cocoa, and caramel finish.",
    price: 89,
    category: "Hot Coffee",
    type: "veg",
    volume: "60 ml",
    image: "",
  },
  {
    _id: "demo-6",
    name: "Cappuccino Italiano",
    description: "Velvety microfoam over a double espresso shot.",
    price: 119,
    category: "Hot Coffee",
    type: "veg",
    volume: "240 ml",
    image: "",
  },
  {
    _id: "demo-7",
    name: "Chicken Grilled Sourdough",
    description: "Tender seasoned chicken breast with herb mayo on artisanal sourdough.",
    price: 189,
    category: "Gourmet Bites",
    type: "non-veg",
    image: "",
  },
  {
    _id: "demo-8",
    name: "Paneer Tikka Croissant",
    description: "Spiced chargrilled paneer in a warm, flaky French butter croissant.",
    price: 169,
    category: "Gourmet Bites",
    type: "veg",
    image: "",
  },
];

/**
 * @param {{ cafe: object | null, menu: unknown[] } | null | undefined} [prefetchedShowcase]
 *        When provided by the parent (e.g. home page), skips duplicate /api/cafe + /api/menu fetches.
 *        `null` means the parent is still loading bundled data.
 */
export function ShowcaseMenu({ prefetchedShowcase } = {}) {
  const mounted = useMounted();
  const reducedMotion = useReducedMotion();
  const cafeId = getShowcaseCafeId();
  const hasApi = Boolean(getApiBaseUrl());

  const [items, setItems] = useState([]);
  const [cafeName, setCafeName] = useState("");
  const [loading, setLoading] = useState(() => prefetchedShowcase === null);
  const [error, setError] = useState("");
  const [usedFallback, setUsedFallback] = useState(false);

  const [cat, setCat] = useState("All");
  const [typeFilter, setTypeFilter] = useState("all");
  const [showAll, setShowAll] = useState(false);

  const categories = useMemo(() => {
    const unique = Array.from(new Set(items.map((it) => it.category).filter(Boolean)));
    return ["All", ...unique];
  }, [items]);

  const filtered = useMemo(() => {
    return items.filter((it) => {
      const matchCat = cat === "All" || it.category === cat;
      const matchType = typeFilter === "all" || it.type === typeFilter;
      return matchCat && matchType;
    });
  }, [items, cat, typeFilter]);

  const visibleItems = showAll ? filtered : filtered.slice(0, 3);

  useEffect(() => {
    setShowAll(false);
  }, [cat, typeFilter, items.length]);

  useEffect(() => {
    if (prefetchedShowcase !== undefined) {
      if (prefetchedShowcase === null) {
        setLoading(true);
        setError("");
        return;
      }
      const { cafe, menu } = prefetchedShowcase;
      const list = Array.isArray(menu) ? menu : [];
      setItems(list.length ? list : FALLBACK_ITEMS);
      setUsedFallback(list.length === 0);
      setCafeName(cafe?.name || "Our café");
      setLoading(false);
      setError("");
      return;
    }

    if (!cafeId || !hasApi) {
      setItems(FALLBACK_ITEMS);
      setUsedFallback(true);
      setCafeName("Coffee Culture");
      setLoading(false);
      return;
    }

    let cancelled = false;
    (async () => {
      setLoading(true);
      setError("");
      try {
        const [menuData, cafeData] = await Promise.all([
          apiFetch(`/api/menu/${cafeId}`),
          apiFetch(`/api/cafe/${cafeId}`).catch(() => null),
        ]);
        if (cancelled) return;
        const list = Array.isArray(menuData) ? menuData : [];
        setItems(list.length ? list : FALLBACK_ITEMS);
        setUsedFallback(list.length === 0);
        setCafeName(cafeData?.name || "Our café");
      } catch (e) {
        if (cancelled) return;
        setError(e?.message || "Could not load menu");
        setItems(FALLBACK_ITEMS);
        setUsedFallback(true);
        setCafeName("Coffee Culture");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [prefetchedShowcase, cafeId, hasApi]);

  const motionProps = (i) => {
    if (!mounted || reducedMotion) return { initial: false, animate: { opacity: 1 } };
    return {
      initial: { opacity: 0, y: 20 },
      animate: { opacity: 1, y: 0 },
      transition: { delay: i * 0.04, duration: 0.35 },
    };
  };

  return (
    <section id="menu" className="relative scroll-mt-24">
      <div className="mx-auto max-w-6xl px-6 pb-16">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full bg-amber-400/40 px-4 py-1.5 text-xs font-bold uppercase tracking-widest text-amber-950">
              <Coffee className="h-3.5 w-3.5" aria-hidden />
              Menu
            </div>
            <h2 className="mt-4 font-display text-3xl font-bold tracking-tight text-stone-900 sm:text-4xl">
              {cafeName ? `${cafeName} — browse` : "What we pour"}
            </h2>
            <p className="mt-2 max-w-2xl text-sm text-stone-600">
              Same items you&apos;ll order at the table. <strong className="text-stone-800">Ordering is disabled here</strong> — when
              you&apos;re here, scan the QR on your table to send to the kitchen.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-amber-200/80 bg-amber-50/90 px-4 py-3 text-xs text-amber-950 shadow-sm">
            <QrCode className="h-5 w-5 shrink-0" aria-hidden />
            <span className="max-w-[220px] font-medium leading-snug">
              In-café ordering only — scan the QR at your seat.
            </span>
          </div>
        </div>

        {!hasApi && (
          <div className="mt-6 flex items-start gap-3 rounded-2xl border border-amber-300/60 bg-amber-50 px-4 py-3 text-sm text-amber-950">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
            <span>
              Set <code className="rounded bg-white/80 px-1.5 py-0.5 text-xs">NEXT_PUBLIC_API_BASE_URL</code> in{" "}
              <code className="rounded bg-white/80 px-1.5 py-0.5 text-xs">.env.local</code> to load your live menu.
            </span>
          </div>
        )}

        {hasApi && !cafeId && (
          <div className="mt-6 flex items-start gap-3 rounded-2xl border border-stone-200 bg-white/80 px-4 py-3 text-sm text-stone-700">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
            <span>
              Add <code className="rounded bg-stone-100 px-1.5 py-0.5 text-xs">NEXT_PUBLIC_SHOWCASE_CAFE_ID</code> (your café
              MongoDB id) to mirror the real menu here.
            </span>
          </div>
        )}

        {error && !usedFallback && (
          <div className="mt-6 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>
        )}

        {loading && (
          <div className="mt-10 flex items-center justify-center gap-2 text-stone-600">
            <Loader2 className="h-5 w-5 animate-spin" />
            Loading menu…
          </div>
        )}

        {!loading && (
          <>
            {/* Filters Row */}
            <div className="mt-8 space-y-3">
              {/* Category Pills */}
              <div className="flex flex-wrap gap-2">
                {categories.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCat(c)}
                    className={`rounded-full px-4 py-2 text-xs font-bold transition cursor-pointer ${
                      cat === c
                        ? "bg-stone-900 text-white shadow-md"
                        : "bg-white/90 text-stone-700 ring-1 ring-stone-200 hover:bg-stone-50"
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>

              {/* Veg / Non-veg Dietary Filter */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setTypeFilter("all")}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    typeFilter === "all"
                      ? "bg-stone-900 text-white"
                      : "bg-white text-stone-600 ring-1 ring-stone-200 hover:bg-stone-50"
                  }`}
                >
                  All dishes
                </button>
                <button
                  type="button"
                  onClick={() => setTypeFilter("veg")}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    typeFilter === "veg"
                      ? "bg-emerald-600 text-white shadow-xs"
                      : "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-100"
                  }`}
                >
                  <span className="w-3.5 h-3.5 rounded-[3px] border border-current flex items-center justify-center p-[2px]">
                    <span className="w-1.5 h-1.5 rounded-full bg-current" />
                  </span>
                  Veg
                </button>
                <button
                  type="button"
                  onClick={() => setTypeFilter("non-veg")}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    typeFilter === "non-veg"
                      ? "bg-rose-600 text-white shadow-xs"
                      : "bg-rose-50 text-rose-800 ring-1 ring-rose-200 hover:bg-rose-100"
                  }`}
                >
                  <span className="w-3.5 h-3.5 rounded-[3px] border border-current flex items-center justify-center p-[2px]">
                    <span className="w-1.5 h-1.5 rounded-full bg-current" />
                  </span>
                  Non-veg
                </button>
                <span className="text-xs text-stone-500 ml-auto font-medium">
                  {filtered.length} {filtered.length === 1 ? "dish" : "dishes"}
                </span>
              </div>
            </div>

            {filtered.length === 0 && (
              <p className="mt-8 text-center text-sm text-stone-500">
                No dishes found matching this selection.
              </p>
            )}

            {/* Menu Cards Grid */}
            <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {visibleItems.map((it, i) => (
                <motion.div key={it._id} {...motionProps(i)}>
                  <MenuCard item={it} viewOnly={true} index={i} />
                </motion.div>
              ))}
            </div>

            {/* Show More / Show Less Button */}
            {filtered.length > 3 && (
              <div className="mt-8 flex justify-center">
                <button
                  type="button"
                  onClick={() => setShowAll((prev) => !prev)}
                  className="inline-flex items-center gap-2 rounded-full border-2 border-stone-300 bg-white px-6 py-2.5 text-sm font-bold text-stone-800 shadow-xs transition hover:border-stone-400 hover:bg-stone-50 active:scale-95 cursor-pointer"
                >
                  <span>{showAll ? "Show less" : `Show more (${filtered.length - 3} more)`}</span>
                </button>
              </div>
            )}

            {usedFallback && (
              <p className="mt-6 text-center text-xs text-stone-500">
                Showing preview items. Scan the table QR at the café to access the full live menu.
              </p>
            )}
          </>
        )}
      </div>
    </section>
  );
}

export default ShowcaseMenu;
