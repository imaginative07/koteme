import { z } from "zod";

/**
 * One quotation item as entered in the builder (or collected by the AI assistant's interview).
 * Field meanings follow the legacy Estimate.php form.
 */
const size3 = z.enum(["Small", "Medium", "Large"]);
/** A parent sheet size typed by the user instead of one from the sheet list (always regular paper). */
const customSheet = z.object({ width: z.number().positive().max(200), height: z.number().positive().max(200), unit: z.enum(["inch", "cm"]) });
export type CustomSheet = z.infer<typeof customSheet>;

export const itemSpecSchema = z
  .object({
    product: z.string().trim().min(1),
    quantity: z.number().int().positive().max(10_000_000),
    pagesInItem: z.number().int().min(1).max(5000).default(1),
    itemSize: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("standard"), value: z.string().regex(/^[^/]+\/\d+$/, "Standard size looks like 1/16") }),
      z.object({ kind: z.literal("custom"), width: z.number().positive(), height: z.number().positive(), unit: z.enum(["mm", "inch"]) }),
    ]),
    printing: z.discriminatedUnion("kind", [
      z.object({
        kind: z.literal("offset"),
        sheetSize: z.string().trim().min(1), // parent sheet, e.g. "23X36" (ignored when customSheet is set)
        customSheet: customSheet.optional(),
        /** Optional: legacy offset jobs could be priced without paper (customer-supplied stock). */
        paper: z.object({ quality: z.string().trim().min(1), gsm: z.number().positive() }).optional(),
        pressSize: z.string().trim().min(1), // e.g. "18X23"
        metpet: z.boolean().default(false),
        colors: z.number().int().min(1).max(8).optional(),
        sides: z.enum(["one", "both"]),
        samePrinting: z.boolean(),
      }),
      z.object({
        kind: z.literal("digital"),
        sheetSize: z.string().trim().min(1), // digital sheet, e.g. "13X19"
        item: z.string().trim().min(1), // digital_printing.printing_item
        sides: z.enum(["one", "both"]),
        /** Paper on a parent sheet. Required for "Only Printing"; when given for any digital job it is charged
         *  (legacy always kept the paper line in the total — verified on 8/8 legacy digital jobs with paper). */
        paper: z
          .object({ sheetSize: z.string().trim().min(1), customSheet: customSheet.optional(), quality: z.string().trim().min(1), gsm: z.number().positive() })
          .optional(),
      }),
      /** No printing (owner 2026-12-25): paper and finishing only; finishing is priced on the whole parent sheet. */
      z.object({
        kind: z.literal("none"),
        sheetSize: z.string().trim().min(1),
        customSheet: customSheet.optional(),
        paper: z.object({ quality: z.string().trim().min(1), gsm: z.number().positive() }).optional(),
      }),
    ]),
    /** kind: quotations saved before Thermal existed have none, which means Normal. */
    lamination: z.object({ type: z.string().trim().min(1), kind: z.enum(["Normal", "Thermal"]).default("Normal"), bothSides: z.boolean() }).optional(),
    binding: z.object({ type: z.string().trim().min(1), size: z.enum(["small", "medium", "large"]) }).optional(),
    coating: z.object({ type: z.string().trim().min(1), bothSides: z.boolean() }).optional(),
    specialEffect: z.object({ type: z.string().trim().min(1), bothSides: z.boolean() }).optional(),
    /** Foiling (key kept as goldFoil for saved quotations): Regular or Digital, priced like Spot UV — see finishing.goldFoil. */
    goldFoil: z
      .object({
        type: z.enum(["Regular", "Digital"]).default("Regular"),
        bothSides: z.boolean(),
        /** Size of the foil itself (owner 2026-12-30). Blank: priced on the whole printed sheet, as before. */
        width: z.number().positive().max(10_000).optional(),
        height: z.number().positive().max(10_000).optional(),
        unit: z.enum(["inch", "cm", "mm"]).optional(), // blank = inch
        quantity: z.number().int().positive().max(10_000_000).optional(), // blank = the item's quantity
      })
      .superRefine((v, ctx) => {
        if (!v.width && !v.height && !v.quantity) return;
        for (const k of ["width", "height"] as const) if (!v[k]) ctx.addIssue({ code: "custom", path: [k], message: `Enter the foil ${k}` });
      })
      .optional(),
    creasingLines: z.number().int().min(1).max(50).optional(),
    /** Plotter / shape cutting: a plotter_cutting size and material (Card, Sticker), see digital.plotterCutting. */
    plotter: z.object({ size: z.string().trim().min(1), material: z.string().trim().min(1) }).optional(),
    punching: z.object({ size: size3, halfCut: z.boolean().default(false), quantity: z.number().int().positive().optional(), dieCharges: z.number().min(0).optional() }).optional(),
    embossing: z.object({ dyeCharges: z.number().min(0).default(0) }).optional(),
    pouch: z.object({ type: z.string().trim().min(1) }).optional(),
    /** rope: paper bag only (paper_bag_rope type); ignored for envelope / box. */
    pasting: z.object({ table: z.enum(["pasting", "box_pasting", "paper_bag_pasting"]), cardQuality: z.string().trim().min(1), size: size3, rope: z.string().trim().min(1).optional() }).optional(),
    grinding: z.boolean().optional(),
    extras: z
      .object({
        designing: z.number().min(0).optional(),
        handling: z.number().min(0).optional(),
        miscellaneous: z.number().min(0).optional(),
      })
      .default({}),
    serviceCharge: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("percent"), value: z.number().min(0).max(1000) }),
      z.object({ kind: z.literal("rupees"), value: z.number().min(0) }),
    ]).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.printing.kind === "offset" && !v.printing.metpet && !v.printing.colors) {
      ctx.addIssue({ code: "custom", path: ["printing", "colors"], message: "Choose the number of printing colours" });
    }
  });

export type ItemSpec = z.infer<typeof itemSpecSchema>;
