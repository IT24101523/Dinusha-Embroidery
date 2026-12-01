import type { StyleSizeItem, StylePartItem } from '@/actions/production';

export interface ProductionStyleLike {
  id: string;
  code: string;
  name: string;
  company?: string;
  qty: number;
  isCompleted?: boolean;
  completedAt?: string | null;
  sizeBreakdown?: StyleSizeItem[];
  parts?: Array<Pick<StylePartItem, 'name' | 'qty'>>;
}

export interface ProductionPlanLike {
  styleId?: string | null;
  styleCode?: string;
  styleName: string;
  partName?: string;
  size?: string;
  planQty: number;
  actualQty: number;
  date?: string;
}

export interface StyleMissingPartDetail {
  partName: string;
  doneQty: number;
  targetSets: number;
  missingQty: number;
}

export interface StylePartProgressMetric {
  partName: string;
  orderQty: number;
  plannedQty: number;
  systemDoneQty: number;
  manualDoneQty: number;
  doneQty: number;
  remainingQty: number;
  missingForStartedDone: number;
  bySize: Map<
    string,
    {
      orderQty: number;
      plannedQty: number;
      systemDoneQty: number;
      manualDoneQty: number;
      doneQty: number;
      remainingQty: number;
    }
  >;
}

export interface StyleSizeProgressMetric {
  size: string;
  orderQty: number;
  plannedQty: number;
  rawPlannedPartPcs: number;
  startedPlannedSets: number;
  systemDoneQty: number;
  rawSystemDonePartPcs: number;
  startedSystemDoneSets: number;
  manualDoneQty: number;
  doneQty: number;
  startedDoneQty: number;
  remainingQty: number;
  isSizeDone: boolean;
  missingParts: StyleMissingPartDetail[];
}

export interface StyleProductionSetMetrics<TStyle extends ProductionStyleLike = ProductionStyleLike> {
  style: TStyle;
  isMultiPart: boolean;
  partNames: string[];
  partCount: number;
  orderQty: number;
  plannedQty: number;
  startedPlannedSets: number;
  rawPlannedPartPcs: number;
  systemDoneQty: number;
  rawSystemDonePartPcs: number;
  startedSystemDoneSets: number;
  manualDoneQty: number;
  doneQty: number;
  startedDoneQty: number;
  incompleteDoneSets: number;
  remaining: number;
  lastPlanDate: string;
  isDone: boolean;
  sizeMetrics: StyleSizeProgressMetric[];
  partMetrics: StylePartProgressMetric[];
  missingNoteText: string;
}

export function matchProductionPlanToStyle(
  plan: Pick<ProductionPlanLike, 'styleId' | 'styleCode' | 'styleName'>,
  style: Pick<ProductionStyleLike, 'id' | 'code' | 'name'>
): boolean {
  if (plan.styleId && plan.styleId === style.id) return true;
  if (style.code && plan.styleCode && plan.styleCode.trim() === style.code.trim()) {
    return true;
  }
  return plan.styleName.trim().toLowerCase() === style.name.trim().toLowerCase();
}

export function resolveProductionPartNames(
  style: Pick<ProductionStyleLike, 'parts'>,
  stylePlans: Array<Pick<ProductionPlanLike, 'partName'>>
): string[] {
  const canonical: string[] = [];
  const lowerSet = new Set<string>();

  for (const p of style.parts || []) {
    const trimmed = (p.name || '').trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (lower === 'all parts') continue;
    if (!lowerSet.has(lower)) {
      lowerSet.add(lower);
      canonical.push(trimmed);
    }
  }

  // Only infer extra part names from plans if Style CRUD didn't define multi-part names
  if (canonical.length === 0) {
    for (const pl of stylePlans) {
      const trimmed = (pl.partName || '').trim();
      if (!trimmed) continue;
      const lower = trimmed.toLowerCase();
      if (lower === 'all parts' || lower === 'main embroidery') continue;
      if (!lowerSet.has(lower)) {
        lowerSet.add(lower);
        canonical.push(trimmed);
      }
    }
  }

  return canonical;
}

/**
 * Computes accurate Set-aware Production metrics for a single Style:
 * - For multi-part styles (e.g. 6 parts = 1 complete garment set), per-size Done Qty is the
 *   minimum completed across ALL parts (Complete Sets), NOT the inflated sum of all parts.
 * - Exposes per-part Done progress and a concise note showing which parts are missing
 *   to complete partially finished sets.
 */
export function computeStyleProductionMetrics<TStyle extends ProductionStyleLike>(
  style: TStyle,
  stylePlans: ProductionPlanLike[]
): StyleProductionSetMetrics<TStyle> {
  const partNames = resolveProductionPartNames(style, stylePlans);
  const isMultiPart = partNames.length > 1;
  const effectiveParts = partNames.length > 0 ? partNames : ['Main Embroidery'];
  const lowerToPart = new Map<string, string>();
  for (const p of effectiveParts) {
    lowerToPart.set(p.toLowerCase(), p);
  }

  const orderQty = Math.max(0, Math.round(Number(style.qty) || 0));
  const rawSizes = (style.sizeBreakdown || []).filter((sz) => (sz.size || '').trim().length > 0);
  const hasDefinedSizes = rawSizes.length > 0;

  interface CellAcc {
    planned: number;
    sysDone: number;
  }

  const perSizePartAcc = new Map<string, Map<string, CellAcc>>();
  const ensureSizeBucket = (szUpper: string) => {
    let partMap = perSizePartAcc.get(szUpper);
    if (!partMap) {
      partMap = new Map<string, CellAcc>();
      for (const pName of effectiveParts) {
        partMap.set(pName, { planned: 0, sysDone: 0 });
      }
      perSizePartAcc.set(szUpper, partMap);
    }
    return partMap;
  };

  for (const sz of rawSizes) {
    ensureSizeBucket(sz.size.trim().toUpperCase());
  }

  const extraSizeKeys: string[] = [];
  let lastPlanDate = style.completedAt ? style.completedAt.split('T')[0] : '';
  let rawPlannedPartPcs = 0;
  let rawSystemDonePartPcs = 0;

  for (const p of stylePlans) {
    const planVal = Math.max(0, Math.round(Number(p.planQty) || 0));
    const actVal = Math.max(0, Math.round(Number(p.actualQty) || 0));
    rawPlannedPartPcs += planVal;
    rawSystemDonePartPcs += actVal;

    if (p.date && (!lastPlanDate || p.date > lastPlanDate)) {
      lastPlanDate = p.date;
    }

    const szUpper = hasDefinedSizes
      ? String(p.size || '').trim().toUpperCase() || '__UNASSIGNED__'
      : '__ALL__';
    if (
      hasDefinedSizes &&
      !rawSizes.some((rs) => rs.size.trim().toUpperCase() === szUpper) &&
      !extraSizeKeys.includes(szUpper)
    ) {
      extraSizeKeys.push(szUpper);
    }

    const partMap = ensureSizeBucket(szUpper);
    const rawPart = (p.partName || '').trim();
    const rawPartLower = rawPart.toLowerCase();

    let targetParts: string[] = [];
    if (!isMultiPart) {
      targetParts = [effectiveParts[0]];
    } else if (rawPartLower === 'all parts') {
      targetParts = effectiveParts;
    } else if (rawPart && lowerToPart.has(rawPartLower)) {
      targetParts = [lowerToPart.get(rawPartLower)!];
    } else {
      targetParts = [effectiveParts[0]];
    }

    for (const tp of targetParts) {
      const cell = partMap.get(tp);
      if (!cell) continue;
      cell.planned += planVal;
      cell.sysDone += actVal;
    }
  }

  const partAccTotals = new Map<
    string,
    {
      planned: number;
      sysDone: number;
      manualDone: number;
      missingForStarted: number;
      bySize: Map<
        string,
        {
          orderQty: number;
          plannedQty: number;
          systemDoneQty: number;
          manualDoneQty: number;
          doneQty: number;
          remainingQty: number;
        }
      >;
    }
  >();
  for (const pName of effectiveParts) {
    partAccTotals.set(pName, {
      planned: 0,
      sysDone: 0,
      manualDone: 0,
      missingForStarted: 0,
      bySize: new Map(),
    });
  }

  const sizeMetrics: StyleSizeProgressMetric[] = [];
  let manualDoneQty = 0;
  let totalCompletePlanSets = 0;
  let totalStartedPlanSets = 0;
  let totalCompleteSysDoneSets = 0;
  let totalStartedSysDoneSets = 0;

  if (hasDefinedSizes) {
    for (const sz of rawSizes) {
      const szUpper = sz.size.trim().toUpperCase();
      const szOrder = Math.max(0, Math.round(Number(sz.qty) || 0));
      const szManual = Math.max(0, Math.round(Number(sz.manualDoneQty || 0)));
      manualDoneQty += szManual;

      const partMap = ensureSizeBucket(szUpper);
      const partValues = effectiveParts.map((pName) => ({
        partName: pName,
        ...(partMap.get(pName) || { planned: 0, sysDone: 0 }),
      }));

      const rawSzPlan = partValues.reduce((s, v) => s + v.planned, 0);
      const rawSzSysDone = partValues.reduce((s, v) => s + v.sysDone, 0);

      const completePlanSets = isMultiPart
        ? Math.min(...partValues.map((v) => v.planned))
        : rawSzPlan;
      const startedPlanSets = isMultiPart
        ? Math.max(...partValues.map((v) => v.planned))
        : rawSzPlan;

      const completeSysSets = isMultiPart
        ? Math.min(...partValues.map((v) => v.sysDone))
        : rawSzSysDone;
      const startedSysSets = isMultiPart
        ? Math.max(...partValues.map((v) => v.sysDone))
        : rawSzSysDone;

      const szDone = completeSysSets + szManual;
      const szStartedDone = startedSysSets + szManual;
      const szRem = Math.max(0, szOrder - szDone);

      totalCompletePlanSets += completePlanSets;
      totalStartedPlanSets += startedPlanSets;
      totalCompleteSysDoneSets += completeSysSets;
      totalStartedSysDoneSets += startedSysSets;

      const missingParts: StyleMissingPartDetail[] =
        isMultiPart && startedSysSets > completeSysSets
          ? partValues
              .filter((v) => v.sysDone < startedSysSets)
              .map((v) => ({
                partName: v.partName,
                doneQty: v.sysDone + szManual,
                targetSets: szStartedDone,
                missingQty: startedSysSets - v.sysDone,
              }))
          : [];

      for (const pv of partValues) {
        const ptAcc = partAccTotals.get(pv.partName)!;
        const pDoneForSize = pv.sysDone + szManual;
        ptAcc.planned += pv.planned;
        ptAcc.sysDone += pv.sysDone;
        ptAcc.manualDone += szManual;
        if (isMultiPart && pv.sysDone < startedSysSets) {
          ptAcc.missingForStarted += startedSysSets - pv.sysDone;
        }
        ptAcc.bySize.set(szUpper, {
          orderQty: szOrder,
          plannedQty: pv.planned,
          systemDoneQty: pv.sysDone,
          manualDoneQty: szManual,
          doneQty: pDoneForSize,
          remainingQty: Math.max(0, szOrder - pDoneForSize),
        });
      }

      sizeMetrics.push({
        size: sz.size,
        orderQty: szOrder,
        plannedQty: completePlanSets,
        rawPlannedPartPcs: rawSzPlan,
        startedPlannedSets: startedPlanSets,
        systemDoneQty: completeSysSets,
        rawSystemDonePartPcs: rawSzSysDone,
        startedSystemDoneSets: startedSysSets,
        manualDoneQty: szManual,
        doneQty: szDone,
        startedDoneQty: szStartedDone,
        remainingQty: szRem,
        isSizeDone: szOrder > 0 && szDone >= szOrder,
        missingParts,
      });
    }

    // Handle any plans whose garment size doesn't match sizeBreakdown rows
    for (const exUpper of extraSizeKeys) {
      const partMap = ensureSizeBucket(exUpper);
      const partValues = effectiveParts.map((pName) => ({
        partName: pName,
        ...(partMap.get(pName) || { planned: 0, sysDone: 0 }),
      }));
      const completePlanSets = isMultiPart
        ? Math.min(...partValues.map((v) => v.planned))
        : partValues.reduce((s, v) => s + v.planned, 0);
      const startedPlanSets = isMultiPart
        ? Math.max(...partValues.map((v) => v.planned))
        : completePlanSets;
      const completeSysSets = isMultiPart
        ? Math.min(...partValues.map((v) => v.sysDone))
        : partValues.reduce((s, v) => s + v.sysDone, 0);
      const startedSysSets = isMultiPart
        ? Math.max(...partValues.map((v) => v.sysDone))
        : completeSysSets;

      totalCompletePlanSets += completePlanSets;
      totalStartedPlanSets += startedPlanSets;
      totalCompleteSysDoneSets += completeSysSets;
      totalStartedSysDoneSets += startedSysSets;

      for (const pv of partValues) {
        const ptAcc = partAccTotals.get(pv.partName)!;
        ptAcc.planned += pv.planned;
        ptAcc.sysDone += pv.sysDone;
        if (isMultiPart && pv.sysDone < startedSysSets) {
          ptAcc.missingForStarted += startedSysSets - pv.sysDone;
        }
      }
    }
  } else {
    // Style has no sizeBreakdown — aggregate across parts directly
    const partMap = ensureSizeBucket('__ALL__');
    const partValues = effectiveParts.map((pName) => ({
      partName: pName,
      ...(partMap.get(pName) || { planned: 0, sysDone: 0 }),
    }));
    totalCompletePlanSets = isMultiPart
      ? Math.min(...partValues.map((v) => v.planned))
      : rawPlannedPartPcs;
    totalStartedPlanSets = isMultiPart
      ? Math.max(...partValues.map((v) => v.planned))
      : rawPlannedPartPcs;
    totalCompleteSysDoneSets = isMultiPart
      ? Math.min(...partValues.map((v) => v.sysDone))
      : rawSystemDonePartPcs;
    totalStartedSysDoneSets = isMultiPart
      ? Math.max(...partValues.map((v) => v.sysDone))
      : rawSystemDonePartPcs;

    for (const pv of partValues) {
      const ptAcc = partAccTotals.get(pv.partName)!;
      ptAcc.planned = pv.planned;
      ptAcc.sysDone = pv.sysDone;
      if (isMultiPart && pv.sysDone < totalStartedSysDoneSets) {
        ptAcc.missingForStarted = totalStartedSysDoneSets - pv.sysDone;
      }
    }
  }

  const partOrderLookup = new Map<string, number>();
  for (const p of style.parts || []) {
    const pName = (p.name || '').trim();
    if (pName) {
      partOrderLookup.set(pName.toLowerCase(), orderQty > 0 ? orderQty : Math.max(0, Number(p.qty) || 0));
    }
  }

  const partMetrics: StylePartProgressMetric[] = effectiveParts.map((pName) => {
    const acc = partAccTotals.get(pName)!;
    const pOrder = orderQty || partOrderLookup.get(pName.toLowerCase()) || 0;
    const pDone = acc.sysDone + acc.manualDone;
    return {
      partName: pName,
      orderQty: pOrder,
      plannedQty: acc.planned,
      systemDoneQty: acc.sysDone,
      manualDoneQty: acc.manualDone,
      doneQty: pDone,
      remainingQty: Math.max(0, pOrder - pDone),
      missingForStartedDone: acc.missingForStarted,
      bySize: acc.bySize,
    };
  });

  const plannedQty = isMultiPart ? totalCompletePlanSets : rawPlannedPartPcs;
  const systemDoneQty = isMultiPart ? totalCompleteSysDoneSets : rawSystemDonePartPcs;
  const doneQty = systemDoneQty + manualDoneQty;
  const startedDoneQty = (isMultiPart ? totalStartedSysDoneSets : rawSystemDonePartPcs) + manualDoneQty;
  const incompleteDoneSets = Math.max(0, startedDoneQty - doneQty);
  const remaining = Math.max(0, orderQty - doneQty);
  const isDone = Boolean(style.isCompleted) || (orderQty > 0 && doneQty >= orderQty);

  let missingNoteText = '';
  if (isMultiPart) {
    if (startedDoneQty === 0) {
      missingNoteText = `Parts ${partNames.length}ම සම්පූර්ණ වූ පසු 1 Complete Set ලෙස ගණනය වේ.`;
    } else if (incompleteDoneSets === 0) {
      missingNoteText = `✓ Complete Sets: ${doneQty.toLocaleString()} (All ${partNames.length} Parts matched).`;
    } else {
      const sizeNotes = sizeMetrics
        .filter((sm) => sm.missingParts.length > 0)
        .map(
          (sm) =>
            `${sm.size} (${sm.doneQty}/${sm.startedDoneQty}): ${sm.missingParts
              .map((mp) => `${mp.partName} (-${mp.missingQty})`)
              .join(', ')}`
        );
      if (sizeNotes.length > 0) {
        missingNoteText = `Complete Sets: ${doneQty.toLocaleString()} / ${startedDoneQty.toLocaleString()} started • අඩු: ${sizeNotes.join(' | ')}`;
      } else {
        const ptNotes = partMetrics
          .filter((pm) => pm.missingForStartedDone > 0)
          .map((pm) => `${pm.partName} (-${pm.missingForStartedDone})`);
        missingNoteText = `Complete Sets: ${doneQty.toLocaleString()} / ${startedDoneQty.toLocaleString()} started • අඩු: ${ptNotes.join(', ')}`;
      }
    }
  }

  return {
    style,
    isMultiPart,
    partNames: partNames.length > 0 ? partNames : effectiveParts,
    partCount: partNames.length > 0 ? partNames.length : 1,
    orderQty,
    plannedQty,
    startedPlannedSets: isMultiPart ? totalStartedPlanSets : rawPlannedPartPcs,
    rawPlannedPartPcs,
    systemDoneQty,
    rawSystemDonePartPcs,
    startedSystemDoneSets: isMultiPart ? totalStartedSysDoneSets : rawSystemDonePartPcs,
    manualDoneQty,
    doneQty,
    startedDoneQty,
    incompleteDoneSets,
    remaining,
    lastPlanDate,
    isDone,
    sizeMetrics,
    partMetrics,
    missingNoteText,
  };
}
