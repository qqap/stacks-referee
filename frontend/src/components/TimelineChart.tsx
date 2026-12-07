import React from 'react';

interface TimelineProps {
  thinkerName: string;
  timeline: {
    years: number[];
    totals: { year: number; count: number }[];
    max_row_peak: number;
    rows: {
      key: string;
      thinker_id: number | null;
      name: string;
      total: number;
      first_year: number;
      last_year: number;
      peak_year: number;
      peak_count: number;
      series: { year: number; count: number }[];
    }[];
  };
  onSelectPerson: (row: { thinker_id: number | null; name: string }) => void;
}

export const TimelineChart: React.FC<TimelineProps> = ({ thinkerName, timeline, onSelectPerson }) => {
  const maxTotal = Math.max(1, ...timeline.totals.map((t) => t.count));
  const maxRow = Math.max(1, timeline.max_row_peak);

  return (
    <div className="space-y-6">
      {/* Upper chart: All citations by year (exact media_13.jpg terracotta coral bars!) */}
      <div className="bg-[#11141a] border border-[#232834] rounded-lg p-4">
        <div className="text-[12.5px] text-[#dce2ed] font-medium">
          All citations, by the year of {thinkerName.split(' ').slice(-1)[0]}'s paper.{' '}
          <span className="text-[#7c8599] font-normal">The number over a bar is its citation event count.</span>
        </div>

        <div className="mt-5 flex items-end gap-2 h-36 px-4">
          {timeline.totals.map((pt) => {
            const pct = Math.max(pt.count > 0 ? 7 : 0, Math.round((pt.count / maxTotal) * 100));
            return (
              <div key={pt.year} className="flex-1 flex flex-col items-center justify-end h-full group">
                <div className="w-full flex flex-col items-center justify-end flex-1">
                  {pt.count > 0 && (
                    <div className="text-[10.5px] text-[#dce2ed] tabular-nums mb-1 font-medium">
                      {pt.count}
                    </div>
                  )}
                  <div
                    className="w-full max-w-[26px] rounded-t-sm bg-[#d96b52] group-hover:bg-[#ea7f66] transition-colors"
                    style={{ height: `${pct}%` }}
                    title={`${pt.year}: ${pt.count} citation events`}
                  />
                </div>
                <div className="text-[10px] text-[#7c8599] tabular-nums mt-1.5 border-t border-[#232834] w-full text-center pt-1">
                  {pt.year}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Lower chart: 12 leading researchers aligned on identical years & unified row height scale */}
      <div className="bg-[#11141a] border border-[#232834] rounded-lg p-4">
        <div className="flex items-baseline justify-between mb-3">
          <div className="text-[12.5px] text-[#dce2ed] font-medium">
            The {timeline.rows.length} leading researchers, on the same years.{' '}
            <span className="text-[#7c8599] font-normal">
              Unified height scale across all rows (tallest bar = {maxRow} citations in one year).
            </span>
          </div>
          <div className="hidden sm:flex gap-6 text-[10.5px] text-[#7c8599]">
            <span>citations</span>
            <span>first–last cited</span>
          </div>
        </div>

        <div className="divide-y divide-[#1c202b]">
          {timeline.rows.map((row) => (
            <div
              key={row.key}
              onClick={() => onSelectPerson({ thinker_id: row.thinker_id, name: row.name })}
              className="grid grid-cols-[160px_1fr_130px] items-center gap-3 pt-4 pb-2.5 hover:bg-[#161a24] cursor-pointer px-1 rounded transition-colors"
            >
              <div className="text-[12px] text-[#dce2ed] truncate font-medium">{row.name}</div>
              <div className="flex items-end gap-1.5 h-10 border-b border-[#232834]">
                {row.series.map((pt) => {
                  const pct = pt.count > 0 ? Math.max(10, Math.round((pt.count / maxRow) * 100)) : 0;
                  const isPeak = pt.year === row.peak_year && pt.count > 0;
                  return (
                    <div key={pt.year} className="flex-1 flex flex-col items-center justify-end h-full relative">
                      {isPeak && (
                        <span className="absolute -top-3.5 text-[9px] text-[#b4bccb] whitespace-nowrap tabular-nums">
                          {pt.year} · {pt.count}
                        </span>
                      )}
                      {pt.count > 0 && (
                        <div
                          className="w-full max-w-[18px] rounded-t-[2px] bg-[#d96b52]"
                          style={{ height: `${pct}%` }}
                          title={`${row.name} in ${pt.year}: ${pt.count}`}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="flex items-center justify-end gap-5 text-[11.5px] tabular-nums">
                <span className="text-[#eef1f7] font-medium">{row.total}</span>
                <span className="text-[#7c8599] w-16 text-right">
                  {row.first_year === row.last_year ? row.first_year : `${row.first_year}–${row.last_year}`}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
