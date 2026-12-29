import Ajv from "ajv";
import standalone from "ajv/dist/standalone/index.js";
import { writeFile } from "node:fs/promises";
import { z } from "zod";
import { guideSchema } from "../src/reader.js";

// Compile ahead of time. Workers cannot generate executable code in a request.
// The shared reader still checks formats, cross-references and public content.
const schema = z.toJSONSchema(
  z.strictObject({
    guide: guideSchema,
    timeZone: z.string().min(1).max(80).optional(),
  }),
  { target: "draft-7" },
);
const ajv = new Ajv({ code: { source: true }, validateFormats: false, inlineRefs: false });
await writeFile("dist/publication.schema.json", JSON.stringify(schema, null, 2) + "\n");
await writeFile("dist/validate.cjs", standalone(ajv, ajv.compile(schema)));
