import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/Badge'

/**
 * Compact badge displayed in the header of each global default policy card,
 * showing how many sites currently inherit that policy section.
 */
export function InheritanceBadge({
  inheriting,
  total,
}: {
  inheriting: number
  total: number
}) {
  const { t } = useTranslation()
  return (
    <Badge tone={inheriting > 0 ? 'brand' : 'neutral'} size="sm">
      {t('globalPolicies.inheritingCount', { count: inheriting, total })}
    </Badge>
  )
}
