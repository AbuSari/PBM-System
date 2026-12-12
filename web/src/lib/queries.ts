import { useQuery } from '@tanstack/react-query'
import { api } from './api'
import type { AssigneeOption, Category, Department, FormTemplate, Product, UserOption } from './types'

export const useDepartments = () =>
  useQuery({ queryKey: ['departments'], queryFn: () => api<Department[]>('/departments'), staleTime: 60_000 })

export const useCategories = () =>
  useQuery({ queryKey: ['categories'], queryFn: () => api<Category[]>('/categories'), staleTime: 60_000 })

export const useUserOptions = (enabled = true) =>
  useQuery({ queryKey: ['user-options'], queryFn: () => api<UserOption[]>('/users/options'), staleTime: 60_000, enabled })

export const useProducts = (all = false) =>
  useQuery({ queryKey: ['products', all], queryFn: () => api<Product[]>(`/products${all ? '?all=true' : ''}`), staleTime: 60_000 })

export const useFormTemplates = () =>
  useQuery({ queryKey: ['form-templates'], queryFn: () => api<FormTemplate[]>('/forms/templates'), staleTime: Infinity })

export const useAssignees = (enabled = true) =>
  useQuery({ queryKey: ['form-assignees'], queryFn: () => api<AssigneeOption[]>('/forms/assignees'), staleTime: 60_000, enabled })
