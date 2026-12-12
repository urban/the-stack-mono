import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Case } from "effect/ui/testing";
import { Button, buttonVariants } from "./Button.ts";
import "./ButtonGallery.css";

const Message = UiSchema.TaggedEnum({ Pressed: { label: Schema.String } });

const ButtonGallery = Html.component({
  name: "ButtonGallery",
  model: Schema.String,
  message: Message,
}).make({
  init: () => "",
  update: { Pressed: (_, { label }) => label },
  view: (h, lastPressed) => {
    const plus = h.span.class("gallery-plus").attr("aria-hidden", "true").children("+");
    return h.main.class("button-gallery").children(
      h.h1("Button matrix"),
      h.p("Tab through the enabled buttons or press one to check activation."),
      h.div.class("button-matrix").children(
        h.table(
          h.thead(
            h.tr(
              ...["Variant", "Label", "Icon only", "Icon and label", "Disabled", "Busy"].map(
                (label) => h.th.attr("scope", "col").children(label),
              ),
            ),
          ),
          h.tbody(
            ...buttonVariants.map((variant) =>
              h.tr.key(variant).children(
                h.th.attr("scope", "row").children(variant),
                h.td(
                  Button(h, {
                    variant,
                    onPress: Message.Pressed({ label: `${variant} label` }),
                  }).children("Add note"),
                ),
                h.td(
                  Button(h, {
                    variant,
                    iconLabel: `Add note (${variant}, icon only)`,
                    onPress: Message.Pressed({ label: `${variant} icon only` }),
                  }).children(plus),
                ),
                h.td(
                  Button(h, {
                    variant,
                    onPress: Message.Pressed({ label: `${variant} icon and label` }),
                  }).children(plus, "Add note"),
                ),
                h.td(Button(h, { variant, disabled: true }).children("Add note")),
                h.td(Button(h, { variant, busy: true }).children("Saving…")),
              ),
            ),
          ),
        ),
      ),
      h.h2("Toolbar and narrow layout"),
      h.div.class("button-gallery-examples").children(
        h.div
          .class("button-toolbar")
          .attr("role", "group")
          .attr("aria-label", "Toolbar")
          .children(
            Button(h, {
              variant: "secondary",
              onPress: Message.Pressed({ label: "toolbar label" }),
            }).children("Add note"),
            Button(h, {
              variant: "secondary",
              iconLabel: "Add note (toolbar, icon only)",
              onPress: Message.Pressed({ label: "toolbar icon only" }),
            }).children(plus),
          ),
        h.div.class("button-narrow").children(
          Button(h, {
            variant: "outline",
            onPress: Message.Pressed({ label: "narrow layout" }),
          }).children("Add a note to this workspace"),
        ),
      ),
      h.p.attr("role", "status").children(lastPressed ? `Pressed: ${lastPressed}` : ""),
    );
  },
});

export const buttonGalleryCases = Case.make(ButtonGallery, { matrix: { props: {} } });
