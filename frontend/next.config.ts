import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      // Tailwind 4 loader (README of @tailwindcss/turbopack) for global
      // stylesheets only. `as: "*.css"` renames the processed file
      // (`x.module.css` would become `x.module.css.css`), which turned every
      // CSS Module into global CSS with unhashed class names. The condition
      // (`turbopack.rules.*.condition`, Next 16 docs) keeps `*.module.css`
      // out of this rule so Next compiles them natively as CSS Modules. No
      // CSS Module uses Tailwind directives, so none needs this loader.
      "*.css": {
        condition: { not: { path: /\.module\.css$/ } },
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
