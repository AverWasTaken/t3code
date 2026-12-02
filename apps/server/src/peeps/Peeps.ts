import * as Layer from "effect/Layer";

import * as Api from "./api.ts";
import * as Runtime from "./runtime.ts";

export { mcpTools } from "./tools.ts";

/** One constant, provided to the tools and to the routes: layers are built once per reference. */
export const runtime = Runtime.layer;

export const layer = Api.layer.pipe(Layer.provide(runtime));
