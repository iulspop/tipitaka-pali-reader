import { HeadContent, Scripts, createRootRoute } from "@tanstack/solid-router";
import { HydrationScript } from "solid-js/web";
import { Suspense } from "solid-js";
import land from "../land.svg";
import sans from "../../../../assets/fonts/reader/Inter.ttf?url";
import serif from "../../../../assets/fonts/reader/GentiumPlus-Italic.ttf?url";
import dashboardStyles from "../style.css?inline";
import agentStyles from "../agents.css?inline";
export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "TPR Admin" },
    ],
  }),
  shellComponent: (props) => (
    <html lang="en">
      <head>
        <style data-tpr-theme innerHTML={dashboardStyles+agentStyles} />
        <link rel="preload" href={sans} as="font" type="font/ttf" crossorigin="anonymous" />
        <link rel="preload" href={serif} as="font" type="font/ttf" crossorigin="anonymous" />
        <link rel="preload" href={land} as="image" />
        <link rel="icon" type="image/png" sizes="32x32" href="/favicon.png?v=tpr-1" />
        <HydrationScript />
      </head>
      <body>
        <HeadContent />
        <Suspense>{props.children}</Suspense>
        <Scripts />
      </body>
    </html>
  ),
});
