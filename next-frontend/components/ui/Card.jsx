export function Card({ className = "", elevated = false, ...props }) {
  const shadow = elevated ? "shadow-luxe" : "shadow-card";
  return (
    <div
      className={`rounded-xl border border-white/60 bg-white/90 dark:border-white/[0.06] dark:bg-slate-900/90 ${shadow} backdrop-blur ${className}`}
      {...props}
    />
  );
}

export function CardHeader({ className = "", ...props }) {
  return <div className={`p-5 pb-0 ${className}`} {...props} />;
}

export function CardContent({ className = "", ...props }) {
  return <div className={`p-5 ${className}`} {...props} />;
}
