import { createRouter, createWebHistory, type RouterHistory } from 'vue-router'
import { auth, NotSignedInError } from '@/auth'
import AppLayout from '../layouts/AppLayout.vue'
import AuthCallbackView from '../views/AuthCallbackView.vue'
import AuthErrorView from '../views/AuthErrorView.vue'
import HomeView from '../views/HomeView.vue'
import SignedOutView from '../views/SignedOutView.vue'
import NoteEditView from '@/views/NoteEditView.vue'
import NotFoundView from '@/views/NotFoundView.vue'
import SharedNoteView from '@/views/SharedNoteView.vue'
import JoinNoteView from '@/views/JoinNoteView.vue'
import WatchSignInView from '@/views/WatchSignInView.vue'

declare module 'vue-router' {
  interface RouteMeta {
    /** Can be opened without signing in */
    public?: boolean
  }
}

async function finishSignIn() {
  try {
    // The first navigation replaces the URL, so the code isn't in the history
    return await auth.completeSignIn()
  } catch (e) {
    console.error('Sign in failed', e)
  }
  // An already used callback URL fails too, but may have a session
  try {
    await auth.getAccessToken()
    return { name: 'home' }
  } catch {
    return { name: 'auth-error' }
  }
}

export function createAppRouter(history: RouterHistory) {
  const router = createRouter({
    history,
    routes: [
      {
        path: '/',
        component: AppLayout,
        children: [
          { path: '', name: 'home', component: HomeView },
          { path: 'notes/:id', name: 'note-edit', component: NoteEditView, props: true },
          // From the page of an edit link, after signing in or registering
          {
            path: 'shared/:token/join',
            name: 'join-note',
            component: JoinNoteView,
            props: true,
          },
          // From the watch settings, with the code of its sign in
          { path: 'watch', name: 'watch', component: WatchSignInView },
          { path: ':pathMatch(.*)*', name: 'not-found', component: NotFoundView },
        ],
      },
      {
        // The links made by POST /api/note/{id}/share, open without an account
        path: '/shared/:token',
        name: 'shared-note',
        component: SharedNoteView,
        props: true,
        meta: { public: true },
      },
      {
        path: '/auth/callback',
        name: 'auth-callback',
        component: AuthCallbackView,
        meta: { public: true },
        beforeEnter: finishSignIn,
      },
      {
        path: '/auth/error',
        name: 'auth-error',
        component: AuthErrorView,
        meta: { public: true },
      },
      {
        path: '/signed-out',
        name: 'signed-out',
        component: SignedOutView,
        meta: { public: true },
      },
    ],
  })

  router.beforeEach(async (to) => {
    if (to.meta.public) return true
    try {
      try {
        await auth.getAccessToken()
        return true
      } catch (e) {
        if (!(e instanceof NotSignedInError)) throw e
        await auth.signIn(to.fullPath)
        return false
      }
    } catch (e) {
      console.error('Could not check the session or start the sign in', e)
      return { name: 'auth-error' }
    }
  })

  return router
}

export default createAppRouter(createWebHistory(import.meta.env.BASE_URL))
