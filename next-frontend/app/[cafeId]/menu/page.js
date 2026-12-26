"use client";

import Image from "next/image";
import { useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams, useRouter } from "next/navigation";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowLeft, Leaf, Star, Search, MapPin, Sparkles, Clock, Heart, Plus } from "lucide-react";
import { apiFetch, sanitizeHttpUrl } from "../../../lib/api";
import { getMenuWithCache } from "../../../lib/menuClient";
import { setCssVarsFromCafe } from "../../../lib/theme";
import { playAddToCart } from "../../../lib/sounds";
import { Button } from "../../../components/ui/Button";
import { Card, CardContent } from "../../../components/ui/Card";
import CustomerBottomNav from "../../../components/CustomerBottomNav";
import { CustomerShell } from "../../../components/CustomerShell";
import SoundControl from "../../../components/SoundControl";
import { Input } from "../../../components/ui/Input";
import { useMounted } from "../../../lib/useMounted";
import { AppLoading } from "../../../components/AppLoading";
import { MenuFloatingCart } from "../../../components/menu/MenuFloatingCart";
import { MenuCard } from "../../../components/menu/MenuCard";
import { useTableGuard } from "../../../lib/useTableGuard";
import { getCafeWithCache } from "../../../lib/cafeClient";

function cartKey(cafeId, tableNumber) {
  return `cart:${cafeId}:table:${tableNumber}`;
}

export default function MenuPage() {
  const mounted = useMounted();
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();

  const cafeId = params.cafeId;
  const tableNumber = useMemo(() => {
    const t = searchParams.get("table");
    return t ? parseInt(t, 10) : null;
  }, [searchParams]);
  const tableToken = useMemo(() => searchParams.get("t") || "", [searchParams]);

  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [cart, setCart] = useState([]);
  const [cafe, setCafe] = useState(null);
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [typeFilter, setTypeFilter] = useState("all");
  const [query, setQuery] = useState("");
  /** guest = not signed in; ok = signed in (may have zero favorites) */
  const [favoritesState, setFavoritesState] = useState({ status: "loading", items: [] });
  const reducedMotion = useReducedMotion();
  const tableGuard = useTableGuard({
    cafeId,
    tableNumber,
    token: tableToken,
    router,
    redirectTo: (table, token) => `/${cafeId}/menu?table=${table}&t=${encodeURIComponent(token)}`,
  });

  useEffect(() => {
    if (!cafeId || !tableNumber) return;
    try {
      const raw = localStorage.getItem(cartKey(cafeId, tableNumber));
      const parsed = raw ? JSON.parse(raw) : [];
      setCart(Array.isArray(parsed) ? parsed : []);
    } catch {
      setCart([]);
    }
  }, [cafeId, tableNumber]);

  const persistCart = (nextCart) => {
    if (!cafeId || !tableNumber) return;
    try {
      localStorage.setItem(cartKey(cafeId, tableNumber), JSON.stringify(nextCart));
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("qrdine-cart-updated"));
      }
    } catch {
      // Ignore storage quota/access errors
    }
  };

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        setLoading(true);
        const data = await getMenuWithCache(cafeId);
        if (!cancelled) setItems(Array.isArray(data) ? data : []);
      } catch (e) {
        if (!cancelled) setError(e.message || "Failed to load menu");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    if (cafeId) load();
    return () => {
      cancelled = true;
    };
  }, [cafeId]);

  useEffect(() => {
    let cancelled = false;
    async function loadCafe() {
      try {
        const data = await getCafeWithCache(cafeId);
        if (!cancelled) setCafe(data);
      } catch {
        if (!cancelled) setCafe(null);
      }
    }
    if (cafeId) loadCafe();
    return () => {
      cancelled = true;
    };
  }, [cafeId]);

  useEffect(() => {
    if (cafe) setCssVarsFromCafe(cafe);
  }, [cafe]);

  useEffect(() => {
    let cancelled = false;
    async function loadFavorites() {
      if (!cafeId) return;
      try {
        const data = await apiFetch(`/api/customers/me/favorites?cafeId=${cafeId}`);
        if (!cancelled) {
          setFavoritesState({
            status: "ok",
            items: Array.isArray(data?.items) ? data.items : [],
          });
        }
      } catch (e) {
        const msg = e?.message || "";
        if (!cancelled) {
          if (msg.includes("401") || msg.includes("Not signed")) {
            setFavoritesState({ status: "guest", items: [] });
          } else {
            setFavoritesState({ status: "error", items: [] });
          }
        }
      }
    }
    loadFavorites();
    return () => {
      cancelled = true;
    };
  }, [cafeId]);

  const add = (item) => {
    playAddToCart();
    setCart((prev) => {
      const found = prev.find((x) => x._id === item._id);
      const next = found
        ? prev.map((x) => (x._id === item._id ? { ...x, qty: x.qty + 1 } : x))
        : [...prev, { _id: item._id, name: item.name, price: item.price, qty: 1 }];
      persistCart(next);
      return next;
    });
  };

  const remove = (item) => {
    setCart((prev) => {
      const next = prev
        .map((x) => (x._id === item._id ? { ...x, qty: x.qty - 1 } : x))
        .filter((x) => x.qty > 0);
      persistCart(next);
      return next;
    });
  };

  const cartCount = cart.reduce((sum, x) => sum + x.qty, 0);
  const total = cart.reduce((sum, x) => sum + x.price * x.qty, 0);
  const categories = useMemo(() => {
    const unique = Array.from(new Set(items.map((it) => it.category).filter(Boolean)));
    return ["All", ...unique];
  }, [items]);

  useEffect(() => {
    if (!categories.includes(selectedCategory)) {
      setSelectedCategory("All");
    }
  }, [categories, selectedCategory]);

  const filteredByCategory = selectedCategory === "All"
    ? items
    : items.filter((it) => it.category === selectedCategory);
  const filteredByType = typeFilter === "all"
    ? filteredByCategory
    : filteredByCategory.filter((it) => it.type === typeFilter);
  const queryLower = query.trim().toLowerCase();
  const filteredItems = queryLower
    ? filteredByType.filter((it) =>
      [it.name, it.description, it.category]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(queryLower))
    )
    : filteredByType;
  const specials = items.filter((it) => it.isSpecial);

  const favoriteRows = useMemo(() => {
    const favorites = favoritesState.items;
    if (!favorites.length || !items.length) return [];
    return favorites
      .map((f) => {
        const byId = f.menuItemId
          ? items.find((it) => String(it._id) === String(f.menuItemId))
          : null;
        const menuItem =
          byId ||
          items.find((it) => String(it.name || "").trim().toLowerCase() === String(f.name || "").trim().toLowerCase());
        if (!menuItem) return null;
        return { ...f, menuItem };
      })
      .filter(Boolean);
  }, [favoritesState.items, items]);

  const openCart = () => {
    if (!tableNumber) return;
    router.push(`/${cafeId}/cart?table=${tableNumber}&t=${encodeURIComponent(tableToken)}`);
  };

  const listItemVariants =
    mounted && !reducedMotion
      ? { hidden: { opacity: 0, y: 12 }, show: { opacity: 1, y: 0 } }
      : { hidden: { opacity: 0 }, show: { opacity: 1 } };

  const listContainerVariants = {
    hidden: { opacity: 0 },
    show: {
      opacity: 1,
      transition: { staggerChildren: reducedMotion ? 0 : 0.05 },
    },
  };

  return (
    <CustomerShell bottomInsetClass="pb-36" className="menu-page-surface">
      {tableGuard.status === "checking" ? (
        <div className="mx-auto w-full max-w-md px-4 pt-10">
          <AppLoading label="Validating table link" />
        </div>
      ) : tableGuard.status === "error" ? (
        <div className="mx-auto w-full max-w-md px-4 pt-16 text-center">
          <div className="text-lg font-semibold text-slate-900">Invalid table link</div>
          <div className="mt-2 text-sm text-slate-600">{tableGuard.error}</div>
        </div>
      ) : (
        <main className="min-h-screen">
          <div className="menu-topbar sticky top-0 z-20 border-b backdrop-blur-xl">
            <div className="mx-auto flex w-full max-w-md min-w-0 items-center justify-between gap-2 px-2 py-2.5 sm:px-4 sm:py-3">
              <div className="min-w-0 flex-1 px-1 sm:px-2">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="menu-muted text-[10px] uppercase tracking-widest">Table</div>
                    <div className="menu-text text-sm font-semibold">{tableNumber ? `Table ${tableNumber}` : "Table ?"}</div>
                  </div>
                  <div className="rounded-full border border-emerald-100 bg-emerald-50 px-3 py-1 text-[11px] font-semibold text-emerald-700">
                    Live menu
                  </div>
                </div>
                <div className="menu-muted mt-2 flex min-w-0 items-center gap-2 text-xs">
                  <MapPin size={12} strokeWidth={2.2} className="menu-text" />
                  <span className="min-w-0 truncate">{cafe?.address || "Freshly brewed, made to order."}</span>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <SoundControl />
              </div>
            </div>
          </div>

          <div className="mx-auto w-full max-w-md min-w-0 px-1 pt-2 sm:px-4 sm:pt-3">
            <div className="menu-panel overflow-hidden rounded-3xl">
              <div
                className="relative h-36 w-full bg-slate-100 sm:h-40"
                style={{
                  backgroundImage: sanitizeHttpUrl(cafe?.brandImageUrl, { allowRelative: true })
                    ? `url(${JSON.stringify(sanitizeHttpUrl(cafe?.brandImageUrl, { allowRelative: true }))})`
                    : "none",
                  backgroundSize: "cover",
                  backgroundPosition: "center",
                }}
              >
                <div className="absolute inset-0 bg-gradient-to-br from-black/60 via-black/30 to-transparent" />
                <div className="absolute bottom-4 left-4 right-4">
                  <div className="flex items-center gap-3">
                    <div className="relative h-12 w-12 overflow-hidden rounded-2xl border border-white/30 bg-white/20">
                      {cafe?.logoUrl ? (
                        <Image
                          src={cafe.logoUrl}
                          alt={cafe?.name || "Cafe"}
                          fill
                          unoptimized
                          sizes="48px"
                          className="object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-xl font-bold text-white">Q</div>
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs uppercase tracking-widest text-white/70">Welcome to</div>
                      <div className="truncate text-lg font-semibold text-white">{cafe?.name || "Cafe"}</div>
                      <div className="mt-1 flex min-w-0 items-center gap-2 text-xs text-white/80">
                        <Sparkles size={12} />
                        <span className="truncate">Chef-curated picks for today</span>
                      </div>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-semibold text-white/90">
                    <span className="rounded-full bg-white/20 px-3 py-1">Popular now</span>
                    <span className="rounded-full bg-white/20 px-3 py-1">Table service</span>
                    <span className="rounded-full bg-white/20 px-3 py-1 flex items-center gap-1">
                      <Clock size={12} /> Avg 10-12 mins
                    </span>
                  </div>
                </div>
              </div>
              <div className="p-3 sm:p-4">
                <div className="relative">
                  <Search size={16} className="menu-muted absolute left-3 top-1/2 -translate-y-1/2" />
                  <Input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search dishes, categories, or ingredients"
                    className="menu-text border-[var(--menu-border-strong)] bg-[var(--menu-surface-strong)] pl-9 placeholder:!text-[color:var(--menu-muted)]"
                  />
                </div>
                <div className="menu-muted mt-3 flex items-center justify-between text-xs">
                  <div>{filteredItems.length} items</div>
                  <div className="rounded-full bg-slate-900 px-3 py-1 text-[11px] font-semibold text-white">
                    Tap to add instantly
                  </div>
                </div>
              </div>
            </div>

            <div className="-mx-1 mt-4 flex snap-x gap-2 overflow-x-auto px-1 pb-2 no-scrollbar">
              {categories.map((category) => {
                const active = selectedCategory === category;
                return (
                  <button
                    key={category}
                    onClick={() => setSelectedCategory(category)}
                    className={`min-h-10 shrink-0 snap-start whitespace-nowrap rounded-full px-4 py-2 text-xs font-semibold transition ${active
                      ? "bg-venue-primary text-white shadow"
                      : "menu-panel menu-muted hover:border-[color:var(--menu-border-strong)]"
                      }`}
                  >
                    {category}
                  </button>
                );
              })}
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                onClick={() => setTypeFilter("all")}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition ${typeFilter === "all" ? "bg-slate-900 text-white" : "menu-panel menu-muted"
                  }`}
              >
                All
              </button>
              <button
                onClick={() => setTypeFilter("veg")}
                className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold transition ${typeFilter === "veg" ? "bg-emerald-500 text-white" : "menu-panel text-emerald-700 border border-emerald-200"
                  }`}
              >
                <Leaf size={12} /> Veg
              </button>
              <button
                onClick={() => setTypeFilter("non-veg")}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition ${typeFilter === "non-veg" ? "bg-rose-500 text-white" : "menu-panel text-rose-700 border border-rose-200"
                  }`}
              >
                Non-veg
              </button>
            </div>

            {!loading && !error && favoritesState.status === "ok" && favoriteRows.length > 0 && (
              <motion.section
                initial={mounted && !reducedMotion ? { opacity: 0, y: 8 } : false}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: reducedMotion ? 0 : 0.35 }}
                className="menu-favorites mt-5 rounded-3xl p-4"
              >
                <div className="menu-text flex items-center gap-2 text-sm font-bold">
                  <Heart className="text-venue-primary" size={20} aria-hidden />
                  Order again — your favorites
                </div>
                <p className="menu-muted mt-1 text-xs">
                  Based on dishes you&apos;ve enjoyed here before. Larger cards for easy tapping.
                </p>
                <div className="mt-4 flex gap-3 overflow-x-auto pb-1 no-scrollbar">
                  {favoriteRows.map(({ menuItem: it, totalQty }, idx) => {
                    const inCart = cart.find((x) => x._id === it._id);
                    return (
                      <div
                        key={it._id}
                        className="min-w-[280px] sm:min-w-[340px] max-w-[360px] shrink-0"
                      >
                        <MenuCard
                          item={{
                            ...it,
                            description: it.description || `Ordered ${totalQty}x by you`,
                          }}
                          cartQty={inCart ? inCart.qty : 0}
                          onAdd={() => add(it)}
                          onRemove={() => remove(it)}
                          index={idx}
                        />
                      </div>
                    );
                  })}
                </div>
              </motion.section>
            )}

            {!loading && !error && favoritesState.status === "ok" && favoriteRows.length === 0 && (
              <p className="menu-panel menu-muted mt-4 rounded-2xl border border-dashed px-4 py-3 text-center text-xs">
                Your favorites will appear here after your first completed order at this café.
              </p>
            )}

            {loading ? (
              <div className="mt-8">
                <AppLoading label="Fetching menu" />
              </div>
            ) : error ? (
              <div className="mt-6 text-sm font-semibold text-red-700">{error}</div>
            ) : (
              <div className="mt-4 space-y-4">
                {specials.length > 0 && (
                  <div className="bg-venue-gradient-soft border-venue-accent rounded-3xl border p-4">
                    <div className="flex items-center justify-between">
                      <div className="text-venue-primary flex items-center gap-2 text-xs font-semibold">
                        <Star size={14} /> Today&apos;s Special
                      </div>
                      <span className="text-venue-primary border-venue-primary rounded-full border bg-white/80 px-3 py-1 text-[11px] font-semibold">
                        Limited
                      </span>
                    </div>
                    <div className="mt-3 grid gap-3">
                      {specials.map((it, idx) => {
                        const inCart = cart.find((x) => x._id === it._id);
                        return (
                          <MenuCard
                            key={it._id}
                            item={it}
                            cartQty={inCart ? inCart.qty : 0}
                            onAdd={() => add(it)}
                            onRemove={() => remove(it)}
                            index={idx}
                          />
                        );
                      })}
                    </div>
                  </div>
                )}
                {filteredItems.length === 0 ? (
                  <div className="menu-panel menu-muted rounded-3xl p-6 text-center text-sm">
                    No dishes match your search. Try another keyword or category.
                  </div>
                ) : (
                  <motion.div
                    className="space-y-4"
                    variants={listContainerVariants}
                    initial="hidden"
                    animate="show"
                  >
                    {filteredItems.map((it, idx) => {
                      const inCart = cart.find((x) => x._id === it._id);
                      return (
                        <motion.div key={it._id} variants={listItemVariants} transition={{ duration: 0.22 }}>
                          <MenuCard
                            item={it}
                            cartQty={inCart ? inCart.qty : 0}
                            onAdd={() => add(it)}
                            onRemove={() => remove(it)}
                            index={idx}
                          />
                        </motion.div>
                      );
                    })}
                  </motion.div>
                )}
              </div>
            )}
          </div>

          <MenuFloatingCart cartCount={cartCount} total={total} onViewCart={openCart} />
          <CustomerBottomNav cafeId={cafeId} tableNumber={tableNumber} tableToken={tableToken} />
        </main>
      )}
    </CustomerShell>
  );
}
