import type { Html } from "effect/ui/html";
import { Button as KitButton } from "effect/ui/kit";
import type { ButtonElement } from "effect/ui/kit";

export const buttonVariants = ["primary", "secondary", "tertiary", "accent", "outline"] as const;

export const Button = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly variant: (typeof buttonVariants)[number];
    readonly element?: ButtonElement<Msg>;
    readonly onPress?: NoInfer<Msg>;
    readonly disabled?: boolean;
    readonly busy?: boolean;
    readonly iconLabel?: string;
  },
) =>
  KitButton(h, {
    element: options.element,
    onPress: options.onPress,
    props: { disabled: options.disabled || options.busy },
  })
    .class("stack-button", `stack-button--${options.variant}`)
    .attrs({
      "aria-busy": options.busy ? "true" : undefined,
      "aria-label": options.iconLabel,
      "data-icon-only": options.iconLabel === undefined ? undefined : "",
    });
