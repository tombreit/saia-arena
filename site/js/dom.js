// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

// Finds, builds and explains elements of the page.

export const $ = (selector, root = document) => root.querySelector(selector);

/**
 * An element with attributes and children. Strings become text nodes, so nothing in here
 * can turn into markup. What is null, undefined or false is left out.
 */
export function h(tag, props = {}, ...children) {
  const isThere = (value) => value !== null && value !== undefined && value !== false;
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (isThere(value)) element.setAttribute(name, value === true ? "" : value);
  }
  element.append(...children.flat().filter(isThere));
  return element;
}

export const spinner = () => h("span", { class: "spinner", "aria-hidden": "true" });

export const numberCell = (text) => h("td", { class: "number" }, text);

/** An element that is a picture: read out and shown on hover as `label`. */
export const picture = (label, props, ...children) =>
  h("span", { ...props, role: "img", "aria-label": label, title: label }, ...children);

/** On-screen keyboards have no Shift + Enter, and cover the lower half of the page. */
export const isTouchScreen = () => matchMedia("(pointer: coarse)").matches;

/** Shows the tooltip that describes this button while pointer or focus are on it. Touching it moves the focus there. */
export function explainOnHover(button) {
  const tooltip = () => document.getElementById(button.getAttribute("aria-describedby"));
  const show = () => {
    // One of them closes the other, and what somebody opened with a click is worth more.
    if (!button.popoverTargetElement?.matches(":popover-open")) tooltip().showPopover({ source: button });
  };
  for (const type of ["mouseenter", "focus", "click"]) button.addEventListener(type, show);
  for (const type of ["mouseleave", "blur"]) button.addEventListener(type, () => tooltip().hidePopover());
}
