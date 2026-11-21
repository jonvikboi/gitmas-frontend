import { useEffect, useRef } from 'react';
import * as echarts from 'echarts/core';
import { PieChart } from 'echarts/charts';
import { TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { MetricSummary } from '../types/workspace';

echarts.use([PieChart, TooltipComponent, CanvasRenderer]);

interface HealthDonutChartProps {
  metrics: MetricSummary[];
}

export function HealthDonutChart({ metrics }: HealthDonutChartProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);

  const counts = {
    Excellent: metrics.filter((m) => m.state === 'Excellent').length,
    Good: metrics.filter((m) => m.state === 'Good').length,
    Fair: metrics.filter((m) => m.state === 'Fair').length,
    Poor: metrics.filter((m) => m.state === 'Poor').length,
  };

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const instance = echarts.init(el, undefined, { renderer: 'canvas' });
    chartRef.current = instance;

    const observer = new ResizeObserver(() => instance.resize());
    observer.observe(el);

    return () => {
      observer.disconnect();
      instance.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const segments = [
      { name: 'Healthy', value: counts.Excellent, itemStyle: { color: '#287550' } },
      { name: 'Learning', value: counts.Good, itemStyle: { color: '#4b70b0' } },
      { name: 'Needs attention', value: counts.Fair, itemStyle: { color: '#c78b1b' } },
      { name: 'Unavailable', value: counts.Poor, itemStyle: { color: '#c75552' } },
    ].filter((s) => s.value > 0);

    const data = segments.length
      ? segments
      : [{ name: 'Waiting', value: 1, itemStyle: { color: 'rgba(110, 133, 173,0.14)' } }];

    chart.setOption({
      animationDuration: 460,
      tooltip: {
        trigger: 'item',
        backgroundColor: 'rgba(255, 255, 255, 0.94)',
        borderColor: 'rgba(109, 130, 166, 0.28)',
        borderWidth: 1,
        textStyle: {
          color: '#17202e',
          fontSize: 12,
        },
      },
      series: [
        {
          type: 'pie',
          radius: ['62%', '86%'],
          center: ['50%', '50%'],
          padAngle: 3,
          itemStyle: {
            borderRadius: 6,
          },
          label: { show: false },
          emphasis: {
            scale: true,
            scaleSize: 4,
          },
          data,
        },
      ],
    });
  }, [counts.Excellent, counts.Good, counts.Fair, counts.Poor]);

  const total = metrics.length;
  const pct = (n: number) => (total > 0 ? Math.round((n / total) * 100) : 0);

  return (
    <div className="gd-donut-layout">
      <div className="gd-donut-ring">
        <div ref={hostRef} className="gd-donut-host" aria-label="Signal health breakdown" />
        <div className="gd-donut-center">
          <strong>{total}</strong>
          <span>SIGNALS</span>
        </div>
      </div>

      <ul className="gd-donut-legend">
        <li>
          <span className="gd-legend-dot is-excellent" />
          <span>Healthy</span>
          <strong>{pct(counts.Excellent)}%</strong>
        </li>
        <li>
          <span className="gd-legend-dot is-good" />
          <span>Learning</span>
          <strong>{pct(counts.Good)}%</strong>
        </li>
        <li>
          <span className="gd-legend-dot is-fair" />
          <span>Attention</span>
          <strong>{pct(counts.Fair)}%</strong>
        </li>
        <li>
          <span className="gd-legend-dot is-poor" />
          <span>Unavailable</span>
          <strong>{pct(counts.Poor)}%</strong>
        </li>
      </ul>
    </div>
  );
}
