<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });
useHead({ title: "Users | ECQS Admin" });

interface UserDTO {
  id: string;
  email: string;
  createdAt: string;
}

const { request } = useApi();
const users = ref<UserDTO[]>([]);
const loading = ref(true);

onMounted(async () => {
  try {
    users.value = await request<UserDTO[]>("/users");
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <div class="max-w-[900px] mx-auto space-y-6">
    <AppBreadcrumbs :items="[{ label: 'Dashboard', to: '/dashboard' }, { label: 'Users' }]" />
    <h1 class="font-display-lg text-display-lg text-on-surface mb-2">Users</h1>

    <div class="bg-surface-container border border-outline-variant rounded overflow-hidden">
      <div v-if="loading" class="p-md text-center text-body-sm text-on-surface-variant">Loading…</div>
      <table v-else class="w-full text-left border-collapse">
        <thead>
          <tr class="border-b border-outline-variant bg-surface-container-low">
            <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant">Email</th>
            <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant w-40">Joined</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-outline-variant bg-surface">
          <tr v-for="user in users" :key="user.id" class="hover:bg-surface-container transition-colors">
            <td class="px-md py-3 text-body-sm text-on-surface">{{ user.email }}</td>
            <td class="px-md py-3 text-code-xs font-code-xs text-on-surface-variant">{{ new Date(user.createdAt).toLocaleDateString() }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
