import { createRouter, createWebHistory } from 'vue-router'
import Home from '@/views/Home.vue'  // 假设这是您的主页
import ERMPage from '@/views/ERMPage.vue'
import impactAnalysis from '../components/impactAnalysis.vue'

const routes = [
  {
    path: '/',
    name: 'Home',
    component: Home
  },
  {
    path: '/erm',
    name: 'ERM',
    component: ERMPage
  },
  {
    path: '/analysis',
    name: 'impactAnalysis',
    component: impactAnalysis
  }
]

const router = createRouter({
  history: createWebHistory(),
  routes
})

export default router