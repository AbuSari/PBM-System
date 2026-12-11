import { useQuery } from '@tanstack/react-query'
import { api } from './api'
import type { Category, Department, UserOption } from './types'

export const useDepartments = () =>
  useQuery({ queryKey: ['departments'], queryFn: () => api<Department[]>('/departments'), staleTime: 60_000 })

export const useCategories = () =>
  useQuery({ queryKey: ['categories'], queryFn: () => api<Category[]>('/categories'), staleTime: 60_000 })

export const useUserOptions = (enabled = true) =>
  useQuery({ queryKey: ['user-options'], queryFn: () => api<UserOption[]>('/users/options'), staleTime: 60_000, enabled })
