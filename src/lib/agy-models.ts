import { isValidModel, REASONING_EFFORTS } from "./preferences";
import type { CodexModel } from "./types";

export function groupAgyModels(output: string): CodexModel[] {
  const models = new Map<string, CodexModel>();
  for (const line of output.split(/\r?\n/)) {
    const [id, name] = line.trim().split("\t");
    if (!id || !name || !isValidModel(id)) continue;
    const effort = REASONING_EFFORTS.find(e => id.endsWith("-" + e) && name.toLowerCase().endsWith(" (" + e + ")"));
    const key = effort ? id.slice(0, -effort.length - 1) : id;
    const model = models.get(key) ?? { id: key, name: effort ? name.slice(0, -effort.length - 3) : name, efforts: [] };
    if (effort) {
      (model.variants ??= {})[effort] = id;
      model.efforts = REASONING_EFFORTS.filter(e => model.variants?.[e]);
    }
    models.set(key, model);
  }
  return [...models.values()];
}

export function selectedModel(models: CodexModel[], id: string) {
  return models.find(model => model.id === id || Object.values(model.variants ?? {}).includes(id));
}
