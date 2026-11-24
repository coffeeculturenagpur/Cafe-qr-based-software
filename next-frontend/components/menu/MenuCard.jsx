"use client";

import Image from "next/image";
import { Coffee, Star } from "lucide-react";

/**
 * Curated warm cafe-inspired gradient palettes for items without an image.
 */
const WARM_GRADIENTS = [
  "from-[#EAD7C5] via-[#DFBA9B] to-[#C08A5E]", // Latte / Caramel
  "from-[#DDBEA9] via-[#CB997E] to-[#A5684E]", // Dark Chocolate Mocha
  "from-[#F0E6D2] via-[#DDB892] to-[#B08968]", // Caramel Macchiato
  "from-[#E6CCB2] via-[#DDB892] to-[#7F5539]", // Espresso Hazelnut
  "from-[#F3E9DC] via-[#E2C29B] to-[#99582A]", // Toffee Amber
  "from-[#EDDCD2] via-[#DBA384] to-[#B06D4D]", // Terracotta Chai
  "from-[#E8D1C5] via-[#C9A690] to-[#8C624E]", // Roasted Cocoa
  "from-[#F5EBE1] via-[#DFD3C3] to-[#A68A78]", // Vanilla Cream
];

function getGradient(item, index) {
  if (typeof index === "number") {
    return WARM_GRADIENTS[Math.abs(index) % WARM_GRADIENTS.length];
  }
  const key = String(item?._id || item?.name || "coffee");
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash << 5) - hash + key.charCodeAt(i);
    hash |= 0;
  }
  return WARM_GRADIENTS[Math.abs(hash) % WARM_GRADIENTS.length];
}

/**
 * CC-Card Component (Coffee Culture Card)
 * Matching the exact design layout:
 * - Left: Veg/Category badges, Title, Description, Price / Volume, and "+ Add to cart" / quantity stepper button.
 * - Right: Rounded image, with elegant gradient fill fallback.
 */
export function MenuCard({
  item,
  cartQty = 0,
  onAdd,
  onRemove,
  index,
  viewOnly = false,
  className = "",
}) {
  if (!item) return null;

  const available = item.isAvailable !== false;
  const isVeg = item.type === "veg" || !item.type;
  const isNonVeg = item.type === "non-veg";
  const gradientClass = getGradient(item, index);
  const inCart = cartQty > 0;

  return (
    <article
      data-component="cc-card"
      className={`group relative overflow-hidden rounded-[24px] sm:rounded-[28px] border border-[#EFE8E1] dark:border-stone-800 bg-[#FAF8F5] dark:bg-[#1C1917] p-3.5 sm:p-5 shadow-xs transition-shadow hover:shadow-md flex flex-row items-stretch justify-between gap-3 sm:gap-4 ${
        !available ? "opacity-75" : ""
      } ${className}`}
    >
      {/* Left Details Column */}
      <div className="flex flex-1 flex-col justify-between min-w-0 pr-1">
        <div>
          {/* Top Badges Row */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Veg / Non-veg Icon */}
            {isVeg && (
              <div className="flex items-center gap-1.5" title="Vegetarian">
                <span className="w-4 h-4 rounded-[4px] border border-[#15803d] flex items-center justify-center p-[2px] bg-white dark:bg-stone-900 shrink-0">
                  <span className="w-2 h-2 rounded-full bg-[#15803d]" />
                </span>
                <span className="text-xs font-semibold text-[#15803d] dark:text-emerald-400">
                  Veg
                </span>
              </div>
            )}
            {isNonVeg && (
              <div className="flex items-center gap-1.5" title="Non-Vegetarian">
                <span className="w-4 h-4 rounded-[4px] border border-[#b91c1c] flex items-center justify-center p-[2px] bg-white dark:bg-stone-900 shrink-0">
                  <span className="w-2 h-2 rounded-full bg-[#b91c1c]" />
                </span>
                <span className="text-xs font-semibold text-[#b91c1c] dark:text-rose-400">
                  Non-veg
                </span>
              </div>
            )}

            {/* Category Pill */}
            {item.category && (
              <span className="bg-[#F5EFEB] dark:bg-stone-800 text-[#6E5A4E] dark:text-stone-300 text-xs font-medium px-2.5 py-0.5 rounded-md">
                {item.category}
              </span>
            )}

            {/* Special Badge */}
            {item.isSpecial && (
              <span className="bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300 text-[11px] font-bold px-2 py-0.5 rounded-md flex items-center gap-1">
                <Star size={11} className="fill-amber-500 text-amber-500" />
                Special
              </span>
            )}
          </div>

          {/* Dish Name */}
          <h3 className="text-lg sm:text-2xl font-bold text-[#1C1917] dark:text-stone-100 tracking-tight leading-snug mt-2 sm:mt-2.5 line-clamp-1">
            {item.name}
          </h3>

          {/* Description */}
          <p className="text-xs sm:text-sm text-[#78716C] dark:text-stone-400 leading-relaxed mt-1 sm:mt-1.5 line-clamp-2">
            {item.description || "Freshly crafted with high quality ingredients, served to order."}
          </p>
        </div>

        {/* Bottom Action Row: Price & Add to Cart / Stepper Button */}
        <div className="mt-3 sm:mt-4 flex items-center justify-between gap-2 pt-1">
          {/* Price & Optional Volume */}
          <div className="flex items-baseline flex-wrap">
            <span className="text-xl sm:text-2xl font-black text-[#1C1917] dark:text-stone-100">
              ₹{Number(item.price || 0).toFixed(0)}
            </span>
            {(item.volume || item.portion) && (
              <span className="text-xs sm:text-sm font-normal text-[#78716C] dark:text-stone-400 ml-1.5">
                / {item.volume || item.portion}
              </span>
            )}
          </div>

          {/* Button / Stepper / View-only indicator */}
          {viewOnly ? (
            <span className="inline-flex items-center text-[11px] font-semibold text-stone-600 dark:text-stone-300 bg-stone-200/70 dark:bg-stone-800 px-3 py-1.5 rounded-xl whitespace-nowrap">
              In-café only
            </span>
          ) : !inCart ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (onAdd && available) onAdd();
              }}
              disabled={!available}
              className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-xl bg-[#A0482B] hover:bg-[#8F3E24] active:scale-95 text-white text-xs sm:text-sm font-semibold shadow-xs transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
            >
              <span className="text-base leading-none font-bold">+</span>
              <span>Add to cart</span>
            </button>
          ) : (
            <div
              className="inline-flex items-center justify-between h-10 min-w-[110px] sm:min-w-[118px] px-1 rounded-xl bg-[#A0482B] text-white shadow-xs"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => {
                  if (onRemove) onRemove();
                }}
                className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-black/15 active:scale-90 transition-transform text-white font-bold text-lg select-none cursor-pointer"
                aria-label={`Decrease quantity of ${item.name}`}
              >
                –
              </button>
              <span className="min-w-[24px] text-center font-bold text-sm sm:text-base text-white select-none">
                {cartQty}
              </span>
              <button
                type="button"
                onClick={() => {
                  if (onAdd && available) onAdd();
                }}
                disabled={!available}
                className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-black/15 active:scale-90 transition-transform text-white font-bold text-lg select-none cursor-pointer disabled:opacity-50"
                aria-label={`Increase quantity of ${item.name}`}
              >
                +
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Right Image / Gradient Fallback */}
      <div className="relative w-28 sm:w-36 md:w-40 shrink-0 self-stretch rounded-2xl overflow-hidden shadow-inner min-h-[112px] sm:min-h-[128px]">
        {item.image ? (
          <Image
            src={item.image}
            alt={item.name}
            fill
            unoptimized
            sizes="(max-width: 640px) 112px, (max-width: 768px) 144px, 160px"
            className="object-cover"
          />
        ) : (
          <div
            className={`absolute inset-0 bg-gradient-to-br ${gradientClass} flex items-center justify-center overflow-hidden`}
          >
            {/* Subtle aesthetic radial highlight */}
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-white/30 via-transparent to-black/10" />
            <Coffee
              className="w-9 h-9 sm:w-11 sm:h-11 text-stone-900/15 relative z-10"
              strokeWidth={1.5}
            />
          </div>
        )}

        {/* Sold out overlay */}
        {!available && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/50 backdrop-blur-[2px] text-[11px] font-bold uppercase tracking-wider text-white text-center px-1">
            Sold out
          </div>
        )}
      </div>
    </article>
  );
}

export default MenuCard;
