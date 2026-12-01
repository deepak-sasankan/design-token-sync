/// <reference types="@figma/plugin-typings" />
/**
 * Figma main thread: reads local variables (works on every Figma plan) and
 * sends them to the UI in the same shape as the REST API, so the shared core
 * can parse both.
 */

figma.showUI(__html__, { width: 520, height: 640, themeColors: true });

async function exportVariables() {
  const collections = await figma.variables.getLocalVariableCollectionsAsync();
  const variables = await figma.variables.getLocalVariablesAsync();
  const variableCollections: Record<string, unknown> = {};
  for (const c of collections) {
    variableCollections[c.id] = {
      id: c.id,
      name: c.name,
      modes: c.modes.map((m) => ({ modeId: m.modeId, name: m.name })),
      defaultModeId: c.defaultModeId,
      remote: c.remote,
    };
  }
  const vars: Record<string, unknown> = {};
  for (const v of variables) {
    vars[v.id] = {
      id: v.id,
      name: v.name,
      variableCollectionId: v.variableCollectionId,
      resolvedType: v.resolvedType,
      valuesByMode: v.valuesByMode,
      description: v.description,
      scopes: v.scopes,
      hiddenFromPublishing: v.hiddenFromPublishing,
      remote: v.remote,
    };
  }
  return {
    status: 200,
    error: false,
    meta: { variableCollections, variables: vars },
    exportedFrom: { fileName: figma.root.name, exportedAt: new Date().toISOString() },
  };
}

figma.ui.onmessage = async (msg: { type: string }) => {
  if (msg.type === "export") {
    try {
      figma.ui.postMessage({ type: "variables", payload: await exportVariables() });
    } catch (err) {
      figma.ui.postMessage({ type: "error", message: String(err) });
    }
  } else if (msg.type === "notify") {
    figma.notify((msg as unknown as { text: string }).text);
  } else if (msg.type === "close") {
    figma.closePlugin();
  }
};
