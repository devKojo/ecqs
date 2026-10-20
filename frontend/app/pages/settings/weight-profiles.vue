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

const COMPONENT_KEYS = WEIGHT_KEYS;
const COMPONENT_LABELS = WEIGHT_LABELS;

const { request } = useApi();
const toast = useToast();

const NAME_MAX = 100;
const DESCRIPTION_MAX = 500;

const profiles = ref<WeightProfileDTO[]>([]);
const loading = ref(true);
const error = ref("");
const saving = ref(false);
const editingId = ref<string | null>(null);
const busyId = ref<string | null>(null);
const deleteTarget = ref<WeightProfileDTO | null>(null);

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
// Each weight has to be a percentage on its own: -10 + 110 also "sums to 100".
const weightsInRange = computed(() => COMPONENT_KEYS.every((k) => Number.isFinite(Number(form.weights[k])) && form.weights[k] >= 0 && form.weights[k] <= 100));
const nameError = computed(() => (form.name.length > NAME_MAX ? `Name can be at most ${NAME_MAX} characters` : ""));
const descriptionError = computed(() => (form.description.length > DESCRIPTION_MAX ? `Description can be at most ${DESCRIPTION_MAX} characters` : ""));
const canSave = computed(() => totalValid.value && weightsInRange.value && Boolean(form.name.trim()) && !nameError.value && !descriptionError.value);
const saveHint = computed(() => {
  if (!form.name.trim()) return "Enter a name to save";
  if (!weightsInRange.value) return "Each weight must be between 0 and 100";
  if (!totalValid.value) return "Weights must sum to 100% to save";
  return "";
});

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
  for (const k of COMPONENT_KEYS) form.weights[k] = Number((profile.weights[k] * 100).toFixed(1));
  editingId.value = profile.id;
  showForm.value = true;
}

function cancelForm() {
  showForm.value = false;
  editingId.value = null;
}

async function save() {
  if (!canSave.value || saving.value) return;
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
    toast.push(editingId.value ? "Profile updated" : "Profile created", { tone: "success", duration: 3000 });
    await load();
  } catch (err) {
    error.value = err instanceof Error ? err.message : "Failed to save weight profile";
  } finally {
    saving.value = false;
  }
}

async function makeDefault(id: string) {
  error.value = "";
  busyId.value = id;
  try {
    await request(`/weight-profiles/${id}/default`, { method: "PUT" });
    await load();
    toast.push("Default profile updated", { tone: "success", duration: 3000 });
  } catch (err) {
    error.value = err instanceof Error ? err.message : "Failed to set the default weight profile";
  } finally {
    busyId.value = null;
  }
}

async function remove() {
  const target = deleteTarget.value;
  if (!target) return;
  error.value = "";
  busyId.value = target.id;
  try {
    await request(`/weight-profiles/${target.id}`, { method: "DELETE" });
    deleteTarget.value = null;
    await load();
    toast.push(`Deleted "${target.name}"`, { tone: "success", duration: 3000 });
  } catch (err) {
    deleteTarget.value = null;
    error.value = err instanceof Error ? err.message : "Failed to delete weight profile";
  } finally {
    busyId.value = null;
  }
}

onMounted(load);
</script>

<template>
  <div class="mx-auto max-w-5xl space-y-6 pb-12">
    <AppBreadcrumbs :items="[{ label: 'Dashboard', to: '/dashboard' }, { label: 'Weight Profiles' }]" />
    <div class="flex flex-wrap items-center justify-between gap-4">
      <div class="min-w-0">
        <h1 class="font-display-lg text-display-lg text-on-surface mb-2">Weight Profiles</h1>
        <p class="text-body-sm text-on-surface-variant">Configure the ECQS component weights used when scoring. The default profile applies to new analyses and the workspace unless you pick another.</p>
      </div>
      <button
        class="shrink-0 whitespace-nowrap bg-primary text-on-primary px-4 py-2 rounded-lg text-body-md font-medium hover:bg-primary-container transition-colors flex items-center gap-2"
        @click="startCreate"
      >
        <span class="material-symbols-outlined text-sm">add</span> New Profile
      </button>
    </div>

    <div v-if="error" class="flex items-center gap-3" role="alert">
      <ErrorTerminal class="flex-1" :message="error" />
      <button v-if="!profiles.length" class="shrink-0 px-3 py-2 rounded-lg border border-outline-variant text-body-sm font-medium hover:bg-surface-container-high" @click="load">Try again</button>
    </div>

    <div v-if="showForm" class="bg-surface-container-lowest border border-outline-variant rounded-xl p-6 space-y-4">
      <h2 class="font-headline-md text-headline-md text-on-surface">{{ editingId ? "Edit Profile" : "New Profile" }}</h2>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <label class="space-y-1">
          <span class="text-label-caps font-label-caps text-on-surface-variant uppercase">Name</span>
          <input v-model="form.name" type="text" :maxlength="NAME_MAX + 20" class="w-full bg-surface border rounded px-3 py-2 text-body-sm outline-none" :class="nameError ? 'border-error' : 'border-outline-variant'">
          <span class="flex justify-between text-[11px]" :class="nameError ? 'text-error' : 'text-on-surface-variant'">
            <span>{{ nameError }}</span><span>{{ form.name.length }}/{{ NAME_MAX }}</span>
          </span>
        </label>
        <label class="space-y-1">
          <span class="text-label-caps font-label-caps text-on-surface-variant uppercase">Description</span>
          <input v-model="form.description" type="text" :maxlength="DESCRIPTION_MAX + 20" class="w-full bg-surface border rounded px-3 py-2 text-body-sm outline-none" :class="descriptionError ? 'border-error' : 'border-outline-variant'">
          <span class="flex justify-between text-[11px]" :class="descriptionError ? 'text-error' : 'text-on-surface-variant'">
            <span>{{ descriptionError }}</span><span>{{ form.description.length }}/{{ DESCRIPTION_MAX }}</span>
          </span>
        </label>
      </div>

      <div class="grid grid-cols-2 md:grid-cols-3 gap-4">
        <label v-for="k in COMPONENT_KEYS" :key="k" class="space-y-1">
          <span class="text-label-caps font-label-caps text-on-surface-variant uppercase">{{ COMPONENT_LABELS[k] }} %</span>
          <input v-model.number="form.weights[k]" type="number" min="0" max="100" step="1" class="w-full bg-surface border rounded px-3 py-2 text-body-sm outline-none" :class="form.weights[k] < 0 || form.weights[k] > 100 ? 'border-error' : 'border-outline-variant'">
        </label>
      </div>

      <p class="text-body-sm" :class="totalValid && weightsInRange ? 'text-primary' : 'text-error'" role="status">
        Total: {{ weightTotal }}% {{ !weightsInRange ? "— each weight must be between 0 and 100" : totalValid ? "" : "— weights must sum to 100%" }}
      </p>

      <div class="flex gap-3">
        <button
          :disabled="saving || !canSave"
          :title="saveHint"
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
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-outline-variant bg-surface-container-highest px-md py-sm">
        <h2 class="font-headline-md text-headline-md text-on-surface">Your profiles</h2>
        <ListCount v-if="!loading && !error" :count="profiles.length" label="profiles" singular="profile" />
      </div>

      <div v-if="loading" class="divide-y divide-outline-variant" role="status" aria-label="Loading weight profiles">
        <div v-for="n in 3" :key="n" class="flex items-center gap-4 px-4 py-4 animate-pulse">
          <div class="h-4 w-40 rounded bg-surface-container-highest" />
          <div class="h-4 w-56 rounded bg-surface-container-highest" />
          <div class="h-4 w-32 rounded bg-surface-container-highest ml-auto" />
        </div>
      </div>
      <div v-else-if="profiles.length === 0" class="p-md text-center text-body-sm text-on-surface-variant">No weight profiles yet.</div>

      <!-- Tablet and desktop: one column per weight -->
      <div v-else class="hidden overflow-x-auto md:block">
        <table class="w-full min-w-[44rem] border-collapse text-left">
          <thead>
            <tr class="border-b border-outline-variant bg-surface-container-low">
              <th scope="col" class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant">Name</th>
              <th v-for="k in WEIGHT_KEYS" :key="k" scope="col" class="w-16 px-2 py-2 text-center text-label-caps font-label-caps text-on-surface-variant">
                <abbr :title="WEIGHT_LABELS[k]" class="cursor-help no-underline">{{ k.toUpperCase() }}</abbr>
              </th>
              <th scope="col" class="w-20 px-2 py-2 text-center text-label-caps font-label-caps text-on-surface-variant">Total</th>
              <th scope="col" class="px-md py-2 text-right text-label-caps font-label-caps text-on-surface-variant">Actions</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-outline-variant bg-surface">
            <tr v-for="p in profiles" :key="p.id" class="hover:bg-surface-container transition-colors">
              <td class="px-md py-3 text-body-sm">
                <div class="flex flex-wrap items-center gap-2 font-medium text-on-surface">
                  {{ p.name }}
                  <span v-if="p.isDefault" class="rounded border border-primary/40 px-1.5 py-0.5 text-[10px] font-bold uppercase text-primary">Default</span>
                </div>
                <div v-if="p.description" class="mt-0.5 text-body-sm text-on-surface-variant">{{ p.description }}</div>
              </td>
              <td v-for="k in WEIGHT_KEYS" :key="k" class="px-2 py-3 text-center" :class="p.weights[k] === 0 ? 'text-on-surface-variant/50' : 'text-on-surface'">
                <span class="block font-code-sm text-code-sm tabular-nums">{{ formatWeightPercent(p.weights[k]) }}</span>
                <span class="mx-auto mt-1 block h-1 w-10 overflow-hidden rounded-full bg-surface-container-highest" aria-hidden="true">
                  <span class="block h-full rounded-full bg-primary" :style="{ width: `${Math.min(100, p.weights[k] * 100)}%` }" />
                </span>
              </td>
              <td
                class="px-2 py-3 text-center font-code-sm text-code-sm tabular-nums"
                :class="weightsTotalIsValid(p.weights) ? 'text-on-surface-variant' : 'font-bold text-error'"
                :title="weightsTotalIsValid(p.weights) ? undefined : 'Weights should total 100%'"
              >
                {{ weightsTotalPercent(p.weights) }}%
              </td>
              <td class="px-md py-3 text-right">
                <div class="flex flex-wrap justify-end gap-x-3 gap-y-1">
                  <button v-if="!p.isDefault" :disabled="busyId === p.id" class="text-primary hover:text-primary-fixed text-label-caps font-label-caps disabled:opacity-60" @click="makeDefault(p.id)">{{ busyId === p.id ? "Saving…" : "Set as default" }}</button>
                  <button class="text-primary hover:text-primary-fixed text-label-caps font-label-caps" @click="startEdit(p)">Edit</button>
                  <button v-if="!p.isDefault" :disabled="busyId === p.id" class="text-error hover:text-error text-label-caps font-label-caps disabled:opacity-60" @click="deleteTarget = p">Delete</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Phone: a card per profile with the six weights in a grid -->
      <ul v-if="!loading && profiles.length" class="divide-y divide-outline-variant bg-surface md:hidden">
        <li v-for="p in profiles" :key="p.id" class="space-y-3 p-4">
          <div>
            <div class="flex flex-wrap items-center gap-2 text-body-sm font-medium text-on-surface">
              {{ p.name }}
              <span v-if="p.isDefault" class="rounded border border-primary/40 px-1.5 py-0.5 text-[10px] font-bold uppercase text-primary">Default</span>
            </div>
            <p v-if="p.description" class="mt-0.5 text-body-sm text-on-surface-variant">{{ p.description }}</p>
          </div>
          <dl class="grid grid-cols-3 gap-2">
            <div v-for="k in WEIGHT_KEYS" :key="k" class="rounded-lg bg-surface-container px-2 py-1.5 text-center">
              <dt class="text-[10px] uppercase tracking-wide text-on-surface-variant"><abbr :title="WEIGHT_LABELS[k]" class="no-underline">{{ k.toUpperCase() }}</abbr></dt>
              <dd class="font-code-sm text-code-sm tabular-nums" :class="p.weights[k] === 0 ? 'text-on-surface-variant/50' : 'text-on-surface'">{{ formatWeightPercent(p.weights[k]) }}</dd>
            </div>
          </dl>
          <p class="text-[12px]" :class="weightsTotalIsValid(p.weights) ? 'text-on-surface-variant' : 'font-bold text-error'">Total {{ weightsTotalPercent(p.weights) }}%</p>
          <div class="flex flex-wrap gap-2">
            <button v-if="!p.isDefault" :disabled="busyId === p.id" class="min-h-10 rounded-lg border border-outline-variant px-3 text-body-sm text-primary disabled:opacity-60" @click="makeDefault(p.id)">{{ busyId === p.id ? "Saving…" : "Set as default" }}</button>
            <button class="min-h-10 rounded-lg border border-outline-variant px-3 text-body-sm text-primary" @click="startEdit(p)">Edit</button>
            <button v-if="!p.isDefault" :disabled="busyId === p.id" class="min-h-10 rounded-lg border border-error px-3 text-body-sm text-error disabled:opacity-60" @click="deleteTarget = p">Delete</button>
          </div>
        </li>
      </ul>
    </div>

    <ConfirmDialog
      :model-value="deleteTarget !== null"
      title="Delete this profile?"
      :message="deleteTarget ? `“${deleteTarget.name}” will be removed. Analyses that used it keep their scores.` : ''"
      confirm-label="Delete"
      tone="danger"
      :loading="busyId !== null && busyId === deleteTarget?.id"
      @update:model-value="!$event && (deleteTarget = null)"
      @confirm="remove"
    />
  </div>
</template>
