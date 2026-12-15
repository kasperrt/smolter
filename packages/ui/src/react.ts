import {
  createElement as h,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { createExampleSource } from "./example-source";
import { createUI } from "./index";
import { createSizeSelector } from "./size-selector";
import type { ElementFactory } from "./types";

const element: ElementFactory<ReactNode> = (tag, props, ...children) =>
  h(tag, props, ...children);
const SizeSelector = createSizeSelector(element, useState, useEffect, useRef);
export const ui = createUI(element, () => h(SizeSelector, {}));
export const useExampleSource = createExampleSource(useState, useEffect);
