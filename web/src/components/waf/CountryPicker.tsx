import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, MagnifyingGlass, Minus, Trash } from '@phosphor-icons/react'
import { Button } from '@/components/ui/Button'
import {
  countriesByContinent,
  countryFlag,
  COUNTRY_NAMES,
  type CountryOption,
} from '@/api/geo'
import { cn } from '@/lib/utils'

/**
 * Searchable, continent-grouped country multi-select.
 *
 * The full ISO list is long, so a search box plus grouped checkboxes beats a
 * native select — operators can type "ger" or scan Europe quickly.
 */
export function CountryPicker({
  selected,
  onChange,
  disabled,
}: {
  selected: string[]
  onChange: (codes: string[]) => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase()
    return countriesByContinent()
      .map((g) => ({
        continent: g.continent,
        countries: g.countries.filter(
          (c) =>
            !q ||
            c.name.toLowerCase().includes(q) ||
            c.code.toLowerCase().includes(q),
        ),
      }))
      .filter((g) => g.countries.length > 0)
  }, [query])

  const toggle = (code: string) => {
    if (disabled) return
    onChange(
      selected.includes(code)
        ? selected.filter((c) => c !== code)
        : [...selected, code],
    )
  }

  /** Selects or clears every country of one continent — the filtered ones when searching. */
  const toggleContinent = (codes: string[], allSelected: boolean) => {
    if (disabled) return
    if (allSelected) {
      onChange(selected.filter((c) => !codes.includes(c)))
      return
    }
    const next = new Set(selected)
    codes.forEach((c) => next.add(c))
    onChange([...next])
  }

  /** Bulk actions apply to the countries currently listed (all of them, or the search matches). */
  const visibleCodes = grouped.flatMap((g) => g.countries.map((c) => c.code))
  const selectVisible = () => {
    if (disabled) return
    const next = new Set(selected)
    visibleCodes.forEach((c) => next.add(c))
    onChange([...next])
  }
  const clearVisible = () => {
    if (disabled) return
    onChange(selected.filter((c) => !visibleCodes.includes(c)))
  }
  const invertVisible = () => {
    if (disabled) return
    const visible = new Set(visibleCodes)
    const keep = selected.filter((c) => !visible.has(c))
    onChange([...keep, ...visibleCodes.filter((c) => !selected.includes(c))])
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="sm" variant="ghost" disabled={disabled} onClick={selectVisible}>
          {t('pages.geo.selectAll')}
        </Button>
        <Button size="sm" variant="ghost" disabled={disabled} onClick={invertVisible}>
          {t('pages.geo.invertSelection')}
        </Button>
        <Button size="sm" variant="ghost" disabled={disabled} onClick={clearVisible}>
          {t('pages.geo.clearAll')}
        </Button>
        <span className="ml-auto text-xs tabular-nums text-fg-subtle">
          {t('pages.geo.selectedCount', { count: selected.length })}
        </span>
      </div>
      <div className="relative">
        <MagnifyingGlass
          weight="duotone"
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle"
        />
        <input
          value={query}
          disabled={disabled}
          placeholder={t('pages.geo.searchCountries')}
          onChange={(e) => setQuery(e.target.value)}
          className="h-9 w-full rounded-md border border-line bg-elevated pl-9 pr-3 text-sm text-fg placeholder:text-fg-subtle/60 focus:border-focus focus:outline-none focus:ring-2 focus:ring-focus/25 disabled:cursor-not-allowed disabled:opacity-60"
        />
      </div>
      <div className="max-h-80 overflow-y-auto rounded-md border border-line">
        {grouped.length === 0 ? (
          <p className="py-6 text-center text-sm text-fg-subtle">
            {t('pages.geo.noCountriesFound')}
          </p>
        ) : (
          grouped.map((group) => {
            const codes = group.countries.map((c) => c.code)
            const selectedCount = codes.filter((c) => selected.includes(c)).length
            const allSelected = selectedCount === codes.length
            return (
            <div key={group.continent}>
              <div className="sticky top-0 z-10 flex items-center justify-between gap-2 bg-recessed px-3 py-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-fg-subtle">
                  {t(`continents.${group.continent}`, group.continent)}
                  <span className="ml-1.5 font-normal normal-case tabular-nums text-fg-subtle">
                    {selectedCount}/{codes.length}
                  </span>
                </span>
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={
                    allSelected
                      ? t('pages.geo.clearContinent', { continent: t(`continents.${group.continent}`, group.continent) })
                      : t('pages.geo.selectContinent', { continent: t(`continents.${group.continent}`, group.continent) })
                  }
                  onClick={() => toggleContinent(codes, allSelected)}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-link transition-colors hover:bg-elevated disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {allSelected ? (
                    <Minus weight="bold" className="h-3 w-3" />
                  ) : (
                    <Check weight="bold" className="h-3 w-3" />
                  )}
                  {allSelected ? t('pages.geo.clearContinentShort') : t('pages.geo.selectContinentShort')}
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2">
                {group.countries.map((c) => (
                  <CountryRow
                    key={c.code}
                    country={c}
                    selected={selected.includes(c.code)}
                    disabled={disabled}
                    onToggle={() => toggle(c.code)}
                  />
                ))}
              </div>
            </div>
            )
          })
        )}
      </div>
      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selected.map((code) => (
            <span
              key={code}
              className="inline-flex items-center gap-1 rounded-full border border-brand/30 bg-brand/10 px-2 py-0.5 text-xs text-brand"
            >
              {countryFlag(code)} {COUNTRY_NAMES[code] ?? code}
              {!disabled && (
                <button
                  type="button"
                  aria-label={`${t('common.delete')} ${code}`}
                  onClick={() => toggle(code)}
                  className="text-fg-brand-strong/70 hover:text-fg-brand-strong"
                >
                  <Trash weight="bold" className="h-3 w-3" />
                </button>
              )}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

function CountryRow({
  country,
  selected,
  disabled,
  onToggle,
}: {
  country: CountryOption
  selected: boolean
  disabled?: boolean
  onToggle: () => void
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={selected}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        'flex items-center gap-2 px-3 py-1.5 text-left text-[13px] transition-colors disabled:cursor-not-allowed disabled:opacity-60',
        selected ? 'bg-brand-soft/60 text-fg-strong' : 'hover:bg-recessed text-fg',
      )}
    >
      <span
        className={cn(
          'flex h-4 w-4 shrink-0 items-center justify-center rounded border',
          selected ? 'border-brand bg-brand text-white' : 'border-fill',
        )}
      >
        {selected && <Check weight="bold" className="h-3 w-3" />}
      </span>
      <span className="text-base leading-none">{countryFlag(country.code)}</span>
      <span className="truncate">{country.name}</span>
    </button>
  )
}
