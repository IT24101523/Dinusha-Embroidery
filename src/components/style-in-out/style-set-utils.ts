import { StyleMasterEntity } from '@/actions/production';
import { StyleBundleEntity } from '@/actions/style-in-out';

export interface MissingPartItem {
  partName: string;
  sentQty: number;
  targetSets: number;
  missingQty: number;
}

export interface SizeSetBreakdown {
  size: string;
  orderQty: number;
  completeInSets: number;
  startedInSets: number;
  completeOutSets: number;
  startedOutSets: number;
  incompleteOutSets: number;
  completeReadySets: number;
  completeInHouseSets: number;
  parts: Array<{
    partName: string;
    inQty: number;
    outQty: number;
    readyQty: number;
    inHouseQty: number;
    missingForStartedOut: number;
  }>;
  missingPartsForStartedOut: MissingPartItem[];
}

export interface StyleSetSummary {
  styleId: string | null;
  styleCode: string;
  styleName: string;
  companyName: string;
  isMultiPart: boolean;
  partNames: string[];
  partCount: number;
  orderSets: number;
  completeInSets: number;
  startedInSets: number;
  rawInPartPcs: number;
  completeOutSets: number;
  startedOutSets: number;
  incompleteOutSets: number;
  rawOutPartPcs: number;
  completeReadySets: number;
  startedReadySets: number;
  rawReadyPartPcs: number;
  completeInHouseSets: number;
  startedInHouseSets: number;
  rawInHousePartPcs: number;
  partTotals: Array<{
    partName: string;
    orderQty: number;
    inQty: number;
    outQty: number;
    readyQty: number;
    inHouseQty: number;
    missingForStartedOut: number;
    sizeInMap: Map<string, number>;
    sizeOutMap: Map<string, number>;
  }>;
  sizeBreakdowns: SizeSetBreakdown[];
  /** Sizes where startedOutSets > completeOutSets (partially sent sets needing missing parts) */
  incompleteSentBySize: Array<{
    size: string;
    completeSets: number;
    startedSets: number;
    incompleteSets: number;
    missingParts: MissingPartItem[];
  }>;
  /** Aggregated missing parts across all incomplete sent sizes */
  missingTotalsByPart: Array<{
    partName: string;
    missingQty: number;
  }>;
  /** Concise note describing what is missing to complete already-sent sets */
  missingNoteText: string;
}

export function matchBundleToStyle(
  bundle: Pick<StyleBundleEntity, 'styleId' | 'styleCode' | 'styleName'>,
  style: StyleMasterEntity
): boolean {
  if (bundle.styleId && bundle.styleId === style.id) return true;
  if (style.code && bundle.styleCode && bundle.styleCode.trim() === style.code.trim()) {
    return true;
  }
  return bundle.styleName.trim().toLowerCase() === style.name.trim().toLowerCase();
}

export function findStyleForBundle(
  bundle: Pick<StyleBundleEntity, 'styleId' | 'styleCode' | 'styleName'>,
  styles: StyleMasterEntity[]
): StyleMasterEntity | null {
  return (
    (bundle.styleId ? styles.find((s) => s.id === bundle.styleId) : undefined) ||
    styles.find(
      (s) =>
        (s.code && bundle.styleCode && s.code.trim() === bundle.styleCode.trim()) ||
        s.name.trim().toLowerCase() === bundle.styleName.trim().toLowerCase()
    ) ||
    null
  );
}

/**
 * Resolves the canonical ordered list of garment parts for a style,
 * combining Style CRUD parts with any explicit non-"All Parts" part names on bundles.
 */
export function resolveStylePartNames(
  style: StyleMasterEntity | null | undefined,
  styleBundles: StyleBundleEntity[]
): string[] {
  const canonical: string[] = [];
  const lowerToCanonical = new Map<string, string>();

  for (const p of style?.parts || []) {
    const trimmed = (p.name || '').trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (lower === 'all parts') continue;
    if (!lowerToCanonical.has(lower)) {
      lowerToCanonical.set(lower, trimmed);
      canonical.push(trimmed);
    }
  }

  for (const b of styleBundles) {
    const raw = (b.partName || '').trim();
    if (!raw || raw.toLowerCase() === 'all parts') continue;
    const tokens = raw
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    for (const tok of tokens) {
      const lower = tok.toLowerCase();
      if (lower === 'all parts') continue;
      if (!lowerToCanonical.has(lower)) {
        lowerToCanonical.set(lower, tok);
        canonical.push(tok);
      }
    }
  }

  return canonical;
}

export interface ComputeStyleSetOptions {
  /**
   * When evaluating a specific Despatch / Gate Pass selection (where all passed bundles
   * are outgoing in that selection even if their current status is IN_HOUSE or READY_FOR_OUT),
   * set treatAllProvidedAsOut = true.
   */
  treatAllProvidedAsOut?: boolean;
}

/**
 * Computes garment Set completion & missing-part notes for a single style.
 * Handles both multi-part styles (e.g. 6 parts = 1 complete set per size) and single-part styles.
 */
export function computeStyleSetSummary(
  style: StyleMasterEntity | null | undefined,
  styleBundles: StyleBundleEntity[],
  options: ComputeStyleSetOptions = {}
): StyleSetSummary {
  const { treatAllProvidedAsOut = false } = options;
  const partNames = resolveStylePartNames(style, styleBundles);
  const effectiveParts = partNames.length > 0 ? partNames : ['Full Garment'];
  const isMultiPart = partNames.length > 1;
  const partCount = partNames.length > 0 ? partNames.length : 1;

  const lowerToPart = new Map<string, string>();
  for (const p of effectiveParts) {
    lowerToPart.set(p.toLowerCase(), p);
  }

  const orderBySize = new Map<string, number>();
  const orderedSizes: string[] = [];
  for (const sz of style?.sizeBreakdown || []) {
    const sName = (sz.size || '').trim();
    if (!sName) continue;
    orderBySize.set(sName, Math.max(0, Number(sz.qty) || 0));
    if (!orderedSizes.includes(sName)) orderedSizes.push(sName);
  }

  for (const b of styleBundles) {
    const sName = (b.size || '').trim() || 'Free Size';
    if (!orderedSizes.includes(sName)) {
      orderedSizes.push(sName);
    }
  }

  // Per-(size, part) accumulators
  interface CellAcc {
    inQty: number;
    outQty: number;
    readyQty: number;
    inHouseQty: number;
  }

  const matrix = new Map<string, Map<string, CellAcc>>();
  const ensureSizeRow = (sz: string) => {
    let row = matrix.get(sz);
    if (!row) {
      row = new Map<string, CellAcc>();
      for (const p of effectiveParts) {
        row.set(p, { inQty: 0, outQty: 0, readyQty: 0, inHouseQty: 0 });
      }
      matrix.set(sz, row);
    }
    return row;
  };

  for (const sz of orderedSizes) {
    ensureSizeRow(sz);
  }

  let rawInPartPcs = 0;
  let rawOutPartPcs = 0;
  let rawReadyPartPcs = 0;
  let rawInHousePartPcs = 0;

  for (const b of styleBundles) {
    const sz = (b.size || '').trim() || 'Free Size';
    const row = ensureSizeRow(sz);

    const tagQty = Math.max(0, Number(b.tagQty) || 0);
    const effGood = Math.max(0, Number(b.goodQty ?? b.tagQty) || 0);
    const isOut = treatAllProvidedAsOut || b.status === 'DISPATCHED';
    const isReady = !treatAllProvidedAsOut && b.status === 'READY_FOR_OUT';

    rawInPartPcs += tagQty;
    if (isOut) rawOutPartPcs += effGood;
    else if (isReady) rawReadyPartPcs += effGood;
    else rawInHousePartPcs += effGood;

    const rawPart = (b.partName || '').trim();
    let targetParts: string[] = [];
    if (!rawPart || rawPart.toLowerCase() === 'all parts' || effectiveParts.length === 1) {
      targetParts = effectiveParts;
    } else {
      const tokens = rawPart
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      for (const tok of tokens) {
        const mapped = lowerToPart.get(tok.toLowerCase());
        if (mapped && !targetParts.includes(mapped)) {
          targetParts.push(mapped);
        }
      }
      if (targetParts.length === 0) {
        targetParts = effectiveParts;
      }
    }

    for (const pName of targetParts) {
      const cell = row.get(pName);
      if (!cell) continue;
      cell.inQty += tagQty;
      if (isOut) cell.outQty += effGood;
      else if (isReady) cell.readyQty += effGood;
      else cell.inHouseQty += effGood;
    }
  }

  const sizeBreakdowns: SizeSetBreakdown[] = [];
  let completeInSets = 0;
  let startedInSets = 0;
  let completeOutSets = 0;
  let startedOutSets = 0;
  let completeReadySets = 0;
  let startedReadySets = 0;
  let completeInHouseSets = 0;
  let startedInHouseSets = 0;

  for (const sz of orderedSizes) {
    const row = ensureSizeRow(sz);
    const cells = effectiveParts.map((pName) => ({
      partName: pName,
      ...(row.get(pName) || { inQty: 0, outQty: 0, readyQty: 0, inHouseQty: 0 }),
    }));

    const szCompleteIn = cells.length > 0 ? Math.min(...cells.map((c) => c.inQty)) : 0;
    const szStartedIn = cells.length > 0 ? Math.max(...cells.map((c) => c.inQty)) : 0;
    const szCompleteOut = cells.length > 0 ? Math.min(...cells.map((c) => c.outQty)) : 0;
    const szStartedOut = cells.length > 0 ? Math.max(...cells.map((c) => c.outQty)) : 0;
    const szCompleteReady = cells.length > 0 ? Math.min(...cells.map((c) => c.readyQty)) : 0;
    const szStartedReady = cells.length > 0 ? Math.max(...cells.map((c) => c.readyQty)) : 0;
    const szCompleteInHouse = cells.length > 0 ? Math.min(...cells.map((c) => c.inHouseQty)) : 0;
    const szStartedInHouse = cells.length > 0 ? Math.max(...cells.map((c) => c.inHouseQty)) : 0;

    completeInSets += szCompleteIn;
    startedInSets += szStartedIn;
    completeOutSets += szCompleteOut;
    startedOutSets += szStartedOut;
    completeReadySets += szCompleteReady;
    startedReadySets += szStartedReady;
    completeInHouseSets += szCompleteInHouse;
    startedInHouseSets += szStartedInHouse;

    const missingPartsForStartedOut: MissingPartItem[] =
      szStartedOut > szCompleteOut
        ? cells
            .filter((c) => c.outQty < szStartedOut)
            .map((c) => ({
              partName: c.partName,
              sentQty: c.outQty,
              targetSets: szStartedOut,
              missingQty: szStartedOut - c.outQty,
            }))
        : [];

    sizeBreakdowns.push({
      size: sz,
      orderQty: orderBySize.get(sz) || 0,
      completeInSets: szCompleteIn,
      startedInSets: szStartedIn,
      completeOutSets: szCompleteOut,
      startedOutSets: szStartedOut,
      incompleteOutSets: Math.max(0, szStartedOut - szCompleteOut),
      completeReadySets: szCompleteReady,
      completeInHouseSets: szCompleteInHouse,
      parts: cells.map((c) => ({
        partName: c.partName,
        inQty: c.inQty,
        outQty: c.outQty,
        readyQty: c.readyQty,
        inHouseQty: c.inHouseQty,
        missingForStartedOut: Math.max(0, szStartedOut - c.outQty),
      })),
      missingPartsForStartedOut,
    });
  }

  const partOrderLookup = new Map<string, number>();
  for (const p of style?.parts || []) {
    const pName = (p.name || '').trim();
    if (pName) {
      partOrderLookup.set(pName.toLowerCase(), p.qty > 0 ? p.qty : style?.qty || 0);
    }
  }

  const partTotals = isMultiPart
    ? partNames.map((pName) => {
        let inQty = 0;
        let outQty = 0;
        let readyQty = 0;
        let inHouseQty = 0;
        let missingForStartedOut = 0;
        const sizeInMap = new Map<string, number>();
        const sizeOutMap = new Map<string, number>();

        for (const sb of sizeBreakdowns) {
          const found = sb.parts.find((pt) => pt.partName === pName);
          if (!found) continue;
          inQty += found.inQty;
          outQty += found.outQty;
          readyQty += found.readyQty;
          inHouseQty += found.inHouseQty;
          missingForStartedOut += found.missingForStartedOut;
          sizeInMap.set(sb.size, found.inQty);
          sizeOutMap.set(sb.size, found.outQty);
        }

        return {
          partName: pName,
          orderQty: partOrderLookup.get(pName.toLowerCase()) ?? (style?.qty || 0),
          inQty,
          outQty,
          readyQty,
          inHouseQty,
          missingForStartedOut,
          sizeInMap,
          sizeOutMap,
        };
      })
    : partNames.length === 1
    ? [
        {
          partName: partNames[0],
          orderQty: partOrderLookup.get(partNames[0].toLowerCase()) ?? (style?.qty || 0),
          inQty: completeInSets,
          outQty: completeOutSets,
          readyQty: completeReadySets,
          inHouseQty: completeInHouseSets,
          missingForStartedOut: 0,
          sizeInMap: new Map(sizeBreakdowns.map((sb) => [sb.size, sb.completeInSets])),
          sizeOutMap: new Map(sizeBreakdowns.map((sb) => [sb.size, sb.completeOutSets])),
        },
      ]
    : [];

  const incompleteSentBySize = sizeBreakdowns
    .filter((sb) => sb.incompleteOutSets > 0)
    .map((sb) => ({
      size: sb.size,
      completeSets: sb.completeOutSets,
      startedSets: sb.startedOutSets,
      incompleteSets: sb.incompleteOutSets,
      missingParts: sb.missingPartsForStartedOut,
    }));

  const missingTotalsByPart = partTotals
    .filter((pt) => pt.missingForStartedOut > 0)
    .map((pt) => ({
      partName: pt.partName,
      missingQty: pt.missingForStartedOut,
    }));

  const incompleteOutSets = Math.max(0, startedOutSets - completeOutSets);

  let missingNoteText = '';
  if (isMultiPart) {
    if (startedOutSets === 0) {
      missingNoteText = `තවමත් කිසිම කොටසක් යවා නැත (${partCount} Parts = 1 Set).`;
    } else if (incompleteOutSets === 0) {
      missingNoteText = `✓ යැවූ ${completeOutSets.toLocaleString()} Sets ම සම්පූර්ණයි (All ${partCount} Parts Complete).`;
    } else {
      const perSizeSegments = incompleteSentBySize.map((szItem) => {
        const partsStr = szItem.missingParts
          .map((mp) => `${mp.partName} (-${mp.missingQty})`)
          .join(', ');
        return `Size ${szItem.size} (${szItem.completeSets}/${szItem.startedSets} sets): ${partsStr}`;
      });
      missingNoteText = `යැවූ ${startedOutSets.toLocaleString()} Sets වලින් ${completeOutSets.toLocaleString()} Complete Sets සම්පූර්ණයි • ඉතිරි ${incompleteOutSets.toLocaleString()} Sets සම්පූර්ණ වීමට අඩු: ${perSizeSegments.join(' | ')}`;
    }
  }

  const firstBundle = styleBundles[0];
  return {
    styleId: style?.id || firstBundle?.styleId || null,
    styleCode: style?.code || firstBundle?.styleCode || '',
    styleName: style?.name || firstBundle?.styleName || 'Unknown Style',
    companyName: style?.company || firstBundle?.companyName || '',
    isMultiPart,
    partNames: isMultiPart ? partNames : partNames.length === 1 ? partNames : [],
    partCount,
    orderSets: style?.qty || 0,
    completeInSets,
    startedInSets,
    rawInPartPcs,
    completeOutSets,
    startedOutSets,
    incompleteOutSets,
    rawOutPartPcs,
    completeReadySets,
    startedReadySets,
    rawReadyPartPcs,
    completeInHouseSets,
    startedInHouseSets,
    rawInHousePartPcs,
    partTotals,
    sizeBreakdowns,
    incompleteSentBySize,
    missingTotalsByPart,
    missingNoteText,
  };
}

/**
 * Groups an arbitrary list of bundles (such as a single Despatch Note / Gate Pass selection)
 * by Style and computes Set completion + missing-parts notes for each style in that group.
 */
export function computeDespatchGroupSetSummaries(
  targetBundles: StyleBundleEntity[],
  styles: StyleMasterEntity[],
  options: ComputeStyleSetOptions = { treatAllProvidedAsOut: true }
): StyleSetSummary[] {
  if (targetBundles.length === 0) return [];

  const grouped = new Map<
    string,
    { style: StyleMasterEntity | null; bundles: StyleBundleEntity[] }
  >();

  for (const b of targetBundles) {
    const matchedStyle = findStyleForBundle(b, styles);
    const key = matchedStyle
      ? `style:${matchedStyle.id}`
      : `name:${(b.styleCode || '').trim().toLowerCase()}::${b.styleName.trim().toLowerCase()}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.bundles.push(b);
    } else {
      grouped.set(key, { style: matchedStyle, bundles: [b] });
    }
  }

  return Array.from(grouped.values()).map(({ style, bundles }) =>
    computeStyleSetSummary(style, bundles, options)
  );
}

