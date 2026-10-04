<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });
useHead({ title: "Weight Profiles | ECQS" });

interface WeightProfileDTO {
  id: string;
  name: string;
  description: string | null;
  weights: { ms: number; ais: number; ss: number; ts: number; ds: number; ps: number };
  isDefault: boolean;
  createdAt: string;
}

const COMPONENT_KEYS = ["ms", "ais", "ss", "ts", "ds", "ps"] as const;
const COMPONENT_LABELS: Record<(typeof COMPONENT_KEYS)[number], string> = {
  ms: "Maintainability",
  ais: "Architectural Integrity",
  ss: "Security",
  ts: "Testing",
  ds: "Documentation",
  ps: "Performance",
};

const { request } = useApi();

const profiles = ref<WeightProfileDTO[]>([]);
const loading = ref(true);
const error = ref("");
const saving = ref(false);
const editingId = ref<string | null>(null);

function emptyForm() {
  return {
    name: "",
    description: "",
    weights: { ms: 25, ais: 20, ss: 20, ts: 15, ds: 10, ps: 10 },
  };
}

const form = reactive(emptyForm());
const showForm = ref(false);

const weightTotal = computed(() => COMPONENT_KEYS.reduce((sum, k) => sum + (Number(form.weights[k]) || 0), 0));
const totalValid = computed(() => Math.abs(weightTotal.value - 100) < 0.5);

async function load() {
  loading.value = true;
  error.value = "";
  try {
    profiles.value = await request<WeightProfileDTO[]>("/weight-profiles");
  } catch (err) {
    error.value = err instanceof Error ? err.message : "Failed to load weight profiles";
  } finally {
    loading.value = false;
  }
}

function startCreate() {
  Object.assign(form, emptyForm());
  editingId.value = null;
  showForm.value = true;
}

function startEdit(profile: WeightProfileDTO) {
  form.name = profile.name;
  form.description = profile.description ?? "";
  for (const k of COMPONENT_KEYS) form.weights[k] = Math.round(profile.weights[k] * 100);
  editingId.value = profile.id;
  showForm.value = true;
}

function cancelForm() {
  showForm.value = false;
  editingId.value = null;
}

async function save() {
  if (!totalValid.value || !form.name.trim()) return;
  saving.value = true;
  error.value = "";
  try {
    const weights = Object.fromEntries(COMPONENT_KEYS.map((k) => [k, form.weights[k] / 100])) as WeightProfileDTO["weights"];
    const body = { name: form.name.trim(), description: form.description.trim() || undefined, weights };
    if (editingId.value) {
      await request(`/weight-profiles/${editingId.value}`, { method: "PATCH", body });
    } else {
      await request("/weight-profiles", { method: "POST", body });
    }
    showForm.value = false;
    await load();
  } catch (err) {
    error.value = err instanceof Error ? err.message : "Failed to save weight profile";
  } finally {
    saving.value = false;
  }
}

async function makeDefault(id: string) {
  error.value = "";
  try {
    await request(`/weight-profiles/${id}/default`, { method: "PUT" });
    await load();
  } catch (err) {
    error.value = err instanceof Error ? err.message : "Failed to set the default weight profile";
  }
}

async function remove(id: string) {
  error.value = "";
  try {
    await request(`/weight-profiles/${id}`, { method: "DELETE" });
    await load();
  } catch (err) {
    error.value = err instanceof Error ? err.message : "Failed to delete weight profile";
  }
}

onMounted(load);
</script>

<template>
  <div class="max-w-[900px] mx-auto space-y-6 pb-12">
    <AppBreadcrumbs :items="[{ label: 'Dashboard', to: '/dashboard' }, { label: 'Weight Profiles' }]" />
    <div class="flex items-center justify-between">
      <div>
        <h1 class="font-display-lg text-display-lg text-on-surface mb-2">Weight Profiles</h1>
        <p class="text-body-sm text-on-surface-variant">Configure the ECQS component weights used when scoring. The default profile applies to new analyses and the workspace unless you pick another.</p>
      </div>
      <button
        class="bg-primary text-on-primary px-4 py-2 rounded-lg text-body-md font-medium hover:bg-primary-container transition-colors flex items-center gap-2"
        @click="startCreate"
      >
        <span class="material-symbols-outlined text-sm">add</span> New Profile
      </button>
    </div>

    <ErrorTerminal v-if="error" :message="error" />

    <div v-if="showForm" class="bg-surface-container-lowest border border-outline-variant rounded-xl p-6 space-y-4">
      <h2 class="font-headline-md text-headline-md text-on-surface">{{ editingId ? "Edit Profile" : "New Profile" }}</h2>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <label class="space-y-1">
          <span class="text-label-caps font-label-caps text-on-surface-variant uppercase">Name</span>
          <input v-model="form.name" type="text" class="w-full bg-surface border border-outline-variant rounded px-3 py-2 text-body-sm outline-none">
        </label>
        <label class="space-y-1">
          <span class="text-label-caps font-label-caps text-on-surface-variant uppercase">Description</span>
          <input v-model="form.description" type="text" class="w-full bg-surface border border-outline-variant rounded px-3 py-2 text-body-sm outline-none">
        </label>
      </div>

      <div class="grid grid-cols-2 md:grid-cols-3 gap-4">
        <label v-for="k in COMPONENT_KEYS" :key="k" class="space-y-1">
          <span class="text-label-caps font-label-caps text-on-surface-variant uppercase">{{ COMPONENT_LABELS[k] }} %</span>
          <input v-model.number="form.weights[k]" type="number" min="0" max="100" class="w-full bg-surface border border-outline-variant rounded px-3 py-2 text-body-sm outline-none">
        </label>
      </div>

      <p class="text-body-sm" :class="totalValid ? 'text-primary' : 'text-error'">
        Total: {{ weightTotal }}% {{ totalValid ? "" : "— weights must sum to 100%" }}
      </p>

      <div class="flex gap-3">
        <button
          :disabled="saving || !totalValid || !form.name.trim()"
          class="bg-primary text-on-primary px-4 py-2 rounded font-label-caps text-label-caps uppercase tracking-wider hover:bg-primary-container transition-all disabled:opacity-60"
          @click="save"
        >
          {{ saving ? "Saving..." : "Save" }}
        </button>
        <button class="px-4 py-2 rounded font-label-caps text-label-caps uppercase tracking-wider border border-outline-variant hover:bg-surface-container-high" @click="cancelForm">
          Cancel
        </button>
      </div>
    </div>

    <div class="bg-surface-container border border-outline-variant rounded overflow-hidden">
      <div v-if="loading" class="p-md text-center text-body-sm text-on-surface-variant">Loading…</div>
      <div v-else-if="profiles.length === 0" class="p-md text-center text-body-sm text-on-surface-variant">No weight profiles yet.</div>
      <table v-else class="w-full text-left border-collapse">
        <thead>
          <tr class="border-b border-outline-variant bg-surface-container-low">
            <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant">Name</th>
            <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant">Weights (MS / AIS / SS / TS / DS / PS)</th>
            <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant w-64 text-right">Actions</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-outline-variant bg-surface">
          <tr v-for="p in profiles" :key="p.id" class="hover:bg-surface-container transition-colors group">
            <td class="px-md py-3 text-body-sm">
              <div class="font-medium text-on-surface flex items-center gap-2">
                {{ p.name }}
                <span v-if="p.isDefault" class="text-[10px] font-bold uppercase text-primary border border-primary/40 rounded px-1.5 py-0.5">Default</span>
              </div>
              <div v-if="p.description" class="text-on-surface-variant text-body-sm mt-0.5">{{ p.description }}</div>
            </td>
            <td class="px-md py-3 font-code-xs text-code-xs text-on-surface-variant">
              {{ Math.round(p.weights.ms * 100) }}% / {{ Math.round(p.weights.ais * 100) }}% / {{ Math.round(p.weights.ss * 100) }}% /
              {{ Math.round(p.weights.ts * 100) }}% / {{ Math.round(p.weights.ds * 100) }}% / {{ Math.round(p.weights.ps * 100) }}%
            </td>
            <td class="px-md py-3 text-right">
              <div class="flex gap-3 justify-end">
                <button v-if="!p.isDefault" class="text-primary hover:text-primary-fixed text-label-caps font-label-caps" @click="makeDefault(p.id)">Set as default</button>
                <button class="text-primary hover:text-primary-fixed text-label-caps font-label-caps" @click="startEdit(p)">Edit</button>
                <button
                  v-if="!p.isDefault"
                  class="text-error hover:text-error text-label-caps font-label-caps"
                  @click="remove(p.id)"
                >
                  Delete
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
