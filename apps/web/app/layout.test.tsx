import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import RootLayout from "./layout";

it("asks the Dark Reader extension to leave the colors of the book alone", () => {
  expect(renderToStaticMarkup(<RootLayout>page</RootLayout>)).toContain('<meta name="darkreader-lock"/>');
});
