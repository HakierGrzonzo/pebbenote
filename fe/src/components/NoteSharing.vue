<script setup lang="ts">
import { ShareAccess, type NoteMemberModel, type ShareLinkModel } from '@/api'
import { apiClient } from '@/apiClient'
import FancyButton from '@/components/FancyButton.vue'
import { confirmPopup } from '@/popup'
import { useNoteEvents } from '@/useNoteEvents'
import { onMounted, ref } from 'vue'

// Who the owner's note is shared with: a view link, an edit link, and the
// people who joined through the edit link. Give it a :key of the note.
const { noteId } = defineProps<{ noteId: string }>()

type Sharing =
  | { state: 'loading' }
  | { state: 'failed' }
  | { state: 'ready'; links: ShareLinkModel[]; members: NoteMemberModel[] }
const sharing = ref<Sharing>({ state: 'loading' })

// The last change asked for, and how it went
type Change =
  | { state: 'idle' }
  | { state: 'working' }
  | { state: 'failed'; message: string }
  // The link was put on the clipboard
  | { state: 'copied'; access: ShareAccess }
const change = ref<Change>({ state: 'idle' })

const LEVELS = [
  {
    access: ShareAccess.READ,
    name: 'View link',
    create: 'Create view link',
    about: 'Anyone with this link can view the note, without signing in.',
  },
  {
    access: ShareAccess.WRITE,
    name: 'Edit link',
    create: 'Create edit link',
    about:
      'Anyone with this link can sign in or create an account, and then edit the note and dictate into it.',
  },
]

function url(link: ShareLinkModel): string {
  // The path is the frontend's own page, whatever origin the backend has
  return window.location.origin + link.path
}

function linkOf(access: ShareAccess): ShareLinkModel | undefined {
  return sharing.value.state === 'ready'
    ? sharing.value.links.find((l) => l.access === access)
    : undefined
}

async function load() {
  try {
    const { links, members } = await apiClient.sharing.getNoteSharing(noteId)
    sharing.value = { state: 'ready', links, members }
  } catch {
    sharing.value = { state: 'failed' }
  }
}

async function retry() {
  sharing.value = { state: 'loading' }
  await load()
}

/** Runs a change, then shows the sharing as it is after it */
async function run(failure: string, request: () => Promise<Change | void>) {
  change.value = { state: 'working' }
  try {
    change.value = (await request()) ?? { state: 'idle' }
  } catch {
    change.value = { state: 'failed', message: failure }
  }
  await load()
}

async function copy(link: ShareLinkModel): Promise<Change> {
  try {
    await navigator.clipboard.writeText(url(link))
    return { state: 'copied', access: link.access }
  } catch {
    // No clipboard access, the link is shown to copy by hand
    return { state: 'idle' }
  }
}

function createLink(access: ShareAccess) {
  return run("Couldn't make a link, try again.", async () =>
    copy(await apiClient.sharing.shareNote(noteId, { access })),
  )
}

function copyLink(link: ShareLinkModel) {
  return run("Couldn't copy the link.", () => copy(link))
}

function revokeLink(link: ShareLinkModel) {
  return run("Couldn't turn the link off, try again.", () =>
    apiClient.sharing.revokeShareLink(noteId, link.note_share_id),
  )
}

function removeMember(member: NoteMemberModel) {
  return run("Couldn't remove them, try again.", () =>
    apiClient.sharing.removeNoteMember(noteId, member.note_member_id),
  )
}

async function makePrivate() {
  const sure = await confirmPopup(
    'Turn off every link to this note and remove everyone who can edit it?',
    'Make private',
  )
  if (!sure) return
  await run("Couldn't make the note private, try again.", () =>
    apiClient.sharing.makeNotePrivate(noteId),
  )
}

function joinedAt(member: NoteMemberModel): string {
  return new Date(member.created_at).toLocaleDateString(undefined, { dateStyle: 'medium' })
}

onMounted(load)
// Like someone joining through the edit link
useNoteEvents((event) => {
  if (event.type === 'all' || event.noteId === noteId) load()
})
</script>

<template>
  <section class="sharing" aria-label="Sharing">
    <p v-if="sharing.state === 'loading'">Loading...</p>
    <p v-else-if="sharing.state === 'failed'" class="row" role="alert">
      Couldn't load who the note is shared with
      <FancyButton @click="retry">Retry</FancyButton>
    </p>
    <template v-else>
      <div v-for="level in LEVELS" :key="level.access" class="level" :data-access="level.access">
        <template v-if="linkOf(level.access)">
          <div class="row">
            <strong>{{ level.name }}</strong>
            <FancyButton
              :disabled="change.state === 'working'"
              @click="copyLink(linkOf(level.access)!)"
            >
              Copy
            </FancyButton>
            <FancyButton
              :disabled="change.state === 'working'"
              @click="revokeLink(linkOf(level.access)!)"
            >
              Turn off
            </FancyButton>
          </div>
          <input
            :value="url(linkOf(level.access)!)"
            readonly
            :aria-label="level.name"
            @focus="($event.target as HTMLInputElement).select()"
          />
          <p>
            {{ change.state === 'copied' && change.access === level.access ? 'Link copied. ' : ''
            }}{{ level.about }}
          </p>
        </template>
        <FancyButton
          v-else
          :disabled="change.state === 'working'"
          @click="createLink(level.access)"
        >
          {{ level.create }}
        </FancyButton>
      </div>
      <div v-if="sharing.members.length > 0" class="members">
        <strong>People who can edit</strong>
        <ul>
          <li v-for="member in sharing.members" :key="member.note_member_id" class="row">
            {{ member.member_name ?? 'Someone' }}, since {{ joinedAt(member) }}
            <FancyButton :disabled="change.state === 'working'" @click="removeMember(member)">
              Remove
            </FancyButton>
          </li>
        </ul>
      </div>
      <p v-if="change.state === 'failed'" role="alert">{{ change.message }}</p>
      <FancyButton
        v-if="sharing.links.length > 0 || sharing.members.length > 0"
        :disabled="change.state === 'working'"
        @click="makePrivate"
      >
        Make private
      </FancyButton>
      <p v-else>Only you can see this note.</p>
    </template>
  </section>
</template>

<style lang="css" scoped>
.sharing {
  display: flex;
  flex-direction: column;
  gap: 12px;
  align-items: flex-start;
}

.level,
.members {
  width: 100%;
}

.row {
  display: flex;
  gap: 16px;
  align-items: center;
}

input {
  width: 100%;
  box-sizing: border-box;
  margin-top: 8px;
  padding: 4px;
  font: inherit;
  color: var(--foreground);
  background-color: var(--background);
  border: 1px solid var(--color8);
}

p {
  margin: 4px 0;
}

ul {
  margin: 8px 0;
  padding-left: 0;
  list-style: none;
}
</style>
