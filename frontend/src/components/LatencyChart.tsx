import { useEffect, useRef } from 'react';
import * as echarts from 'echarts/core';
import { LineChart } from 'echarts/charts';
import { GridComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { formatTime, type ReadingPoint } from '../types/workspace';

echarts.use([LineChart, GridComponent, TooltipComponent, CanvasRenderer]);

interface LatencyChartProps {
  readings: ReadingPoint[];
  timeZone?: string;
}

export function LatencyChart({ readings, timeZone }: LatencyChartProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const instance = echarts.init(el, undefined, { renderer: 'canvas' });
    chartRef.current = instance;

    const observer = new ResizeObserver(() => {
      instance.resize();
    });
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

    const times = readings.map((row) =>
      formatTime(row.event_at, timeZone, { timeStyle: 'medium' }),
    );
    const values = readings.map((row) => Number(row.value.toFixed(2)));
    const avg =
      values.length > 0
        ? Number((values.reduce((sum, v) => sum + v, 0) / values.length).toFixed(2))
        : 0;
    const baselineSeries = values.map(() => avg);
    const maxVal = Math.max(5, ...values);

    chart.setOption(
      {
        animationDuration: 420,
        animationEasing: 'cubicOut',
        grid: {
          top: 22,
          right: 18,
          bottom: 34,
          left: 52,
        },
        tooltip: {
          trigger: 'axis',
          backgroundColor: 'rgba(10, 28, 22, 0.94)',
          borderColor: 'rgba(139, 235, 191, 0.28)',
          borderWidth: 1,
          textStyle: {
            color: '#edf9f2',
            fontFamily: 'Inter, "Segoe UI", system-ui, sans-serif',
            fontSize: 12,
          },
          axisPointer: {
            type: 'line',
            lineStyle: {
              color: 'rgba(139, 235, 191, 0.45)',
              width: 1,
              type: 'dashed',
            },
          },
          valueFormatter: (val: unknown) => `${val} ms`,
        },
        xAxis: {
          type: 'category',
          boundaryGap: false,
          data: times,
          axisLine: { lineStyle: { color: 'rgba(189, 242, 208, 0.12)' } },
          axisTick: { show: false },
          axisLabel: {
            color: '#7da194',
            fontSize: 11,
            margin: 12,
          },
        },
        yAxis: {
          type: 'value',
          min: 0,
          max: Math.ceil(maxVal * 1.2),
          splitNumber: 4,
          axisLine: { show: false },
          axisTick: { show: false },
          splitLine: {
            lineStyle: {
              color: 'rgba(189, 242, 208, 0.08)',
              type: 'dashed',
            },
          },
          axisLabel: {
            color: '#7da194',
            fontSize: 11,
            formatter: '{value} ms',
          },
        },
        series: [
          {
            name: 'Connection time',
            type: 'line',
            smooth: 0.42,
            showSymbol: false,
            symbol: 'circle',
            symbolSize: 8,
            data: values,
            lineStyle: {
              width: 2.8,
              color: '#4ce09b',
              shadowColor: 'rgba(76, 224, 155, 0.45)',
              shadowBlur: 12,
            },
            itemStyle: {
              color: '#bdf2d0',
              borderColor: '#145f49',
              borderWidth: 2,
            },
            areaStyle: {
              color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                { offset: 0, color: 'rgba(46, 189, 133, 0.34)' },
                { offset: 0.7, color: 'rgba(20, 95, 73, 0.12)' },
                { offset: 1, color: 'rgba(10, 28, 22, 0)' },
              ]),
            },
          },
          {
            name: 'Window average',
            type: 'line',
            smooth: true,
            showSymbol: false,
            data: baselineSeries,
            lineStyle: {
              width: 1.5,
              type: 'dashed',
              color: 'rgba(210, 238, 224, 0.36)',
            },
          },
        ],
      },
      true,
    );
  }, [readings, timeZone]);

  return (
    <div className="gd-chart-wrap">
      {readings.length === 0 ? (
        <div className="gd-chart-empty">Waiting for live connection readings…</div>
      ) : null}
      <div ref={hostRef} className="gd-echarts-host" aria-label="Connection latency chart" />
    </div>
  );
}
