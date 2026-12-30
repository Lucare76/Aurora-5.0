'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { isCategoryCompatibleWithTransactionType } from '@/domain/accounting/category-compatibility'
import type { Category } from '@/types/database'

function compareCategoryNames(a: Category, b: Category) {
  return a.name.localeCompare(b.name, 'it', { sensitivity: 'base', numeric: true })
}

export interface CategoryTreeNode {
  category: Category
  children: Category[]
}

export function buildCategoryTree(categories: Category[], type?: 'income' | 'expense' | 'both'): CategoryTreeNode[] {
  const matchesType = (category: Category) => {
    if (!type) return true
    // 'both' as the requested type is never actually used by any caller today
    // (callers pass a real transaction type, income/expense); kept literal to
    // avoid changing this untested edge case's behavior.
    if (type === 'both') return category.type === 'both'
    return isCategoryCompatibleWithTransactionType(type, category.type)
  }

  return categories
    .filter((category) => !category.parent_id && matchesType(category))
    .sort(compareCategoryNames)
    .map((category) => ({
      category,
      children: categories.filter((child) => child.parent_id === category.id && matchesType(child)).sort(compareCategoryNames),
    }))
}

export function useCategories() {
  const [categories, setCategories] = useState<Category[]>([])
  const [loading, setLoading] = useState(true)
  const supabase = useMemo(() => createClient(), [])

  const fetchCategories = useCallback(async () => {
    setLoading(true)
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser()

    if (userError || !user) {
      setCategories([])
      setLoading(false)
      return
    }

    const { data, error } = await supabase
      .from('categories')
      .select('*')
      .eq('user_id', user.id)
      .order('sort_order', { ascending: true })

    if (!error && data) setCategories([...data].sort(compareCategoryNames))
    setLoading(false)
  }, [supabase])

  useEffect(() => {
    fetchCategories()
  }, [fetchCategories])

  const incomeCategories = categories.filter((c) => c.type === 'income' || c.type === 'both')
  const expenseCategories = categories.filter((c) => c.type === 'expense' || c.type === 'both')
  const getCategoryTree = useCallback(
    (type?: 'income' | 'expense' | 'both') => buildCategoryTree(categories, type),
    [categories],
  )

  return { categories, incomeCategories, expenseCategories, loading, refetch: fetchCategories, getCategoryTree }
}
