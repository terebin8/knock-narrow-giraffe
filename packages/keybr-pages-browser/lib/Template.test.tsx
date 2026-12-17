import { test } from "node:test";
import { FakeIntlProvider } from "@keybr/intl";
import { PageDataContext } from "@keybr/pages-shared";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { equal, isNotNull } from "rich-assert";
import { Template } from "./Template.tsx";

test("render", () => {
  const r = render(
    <PageDataContext.Provider
      value={{
        base: "https://www.keybr.com/",
        locale: "en",
        user: null,
        publicUser: {
          id: null,
          name: "name",
          imageUrl: null,
        },
        settings: null,
      }}
    >
      <FakeIntlProvider>
        <MemoryRouter>
          <Template path="/page">
            <div>hello</div>
          </Template>
        </MemoryRouter>
      </FakeIntlProvider>
    </PageDataContext.Provider>,
  );

  isNotNull(r.queryByText("hello"));
  equal(r.container.querySelectorAll("main").length, 1);
  equal(
    r.container.querySelector("main")?.parentElement?.children.length,
    process.env.NODE_ENV === "production" ? 2 : 3,
  );
  equal(r.container.querySelectorAll('[id^="keybr_"]').length, 0);
  equal(r.queryByText("Remove Ads"), null);

  r.unmount();
});

test("render alt", () => {
  const r = render(
    <PageDataContext.Provider
      value={{
        base: "https://www.keybr.com/",
        locale: "en",
        user: null,
        publicUser: {
          id: "abc",
          name: "name",
          imageUrl: null,
          premium: true,
        },
        settings: null,
      }}
    >
      <FakeIntlProvider>
        <MemoryRouter>
          <Template path="/page">
            <div>hello</div>
          </Template>
        </MemoryRouter>
      </FakeIntlProvider>
    </PageDataContext.Provider>,
  );

  isNotNull(r.queryByText("hello"));
  equal(r.container.querySelectorAll("main").length, 1);
  equal(
    r.container.querySelector("main")?.parentElement?.children.length,
    process.env.NODE_ENV === "production" ? 2 : 3,
  );
  equal(r.container.querySelectorAll('[id^="keybr_"]').length, 0);
  equal(r.queryByText("Remove Ads"), null);

  r.unmount();
});
