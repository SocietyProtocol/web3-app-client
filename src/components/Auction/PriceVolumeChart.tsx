"use client";

import { formatAuto } from "@/utils/format";
import { Paper, Stack, Typography, useTheme, Box } from "@mui/material";
import {
  Area,
  AreaChart,
  Label,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export interface PriceVolumeChartProps {
  series?: Array<{ label: number; value: number }>;
  xReferenceLines?: Array<{ value: number; label: string }>;
}

export const PriceVolumeChart = ({
  series = [],
  xReferenceLines = [],
}: PriceVolumeChartProps) => {
  const theme = useTheme();

  return (
    <Stack
      sx={{
        flex: 1,
      }}
    >
      <Paper
        elevation={0}
        sx={{
          padding: { xs: "16px 12px", sm: "23px 18px" },
          backgroundColor: "transparent",
          border: (theme) => `1px solid ${theme.palette.border.area}`,
          borderRadius: "12px",
          display: "flex",
          flexDirection: "column",
          gap: 2,
          flex: 1,
          position: "relative",
        }}
      >
        <Stack
          direction="row"
          alignItems="center"
          justifyContent="space-between"
          spacing={1.25}
          sx={{ minHeight: 40 }}
        >
          <Typography
            variant="subtitle1"
            component="h3"
            color="primary.main"
            sx={{ fontSize: "1.125rem", fontWeight: 500, lineHeight: 1.2 }}
          >
            Price / Volume
          </Typography>
          <Stack direction="row" spacing={2} alignItems="center">
            <Stack direction="row" spacing={0.75} alignItems="center">
              <Box
                sx={{
                  width: 10,
                  height: 2,
                  bgcolor: "chart.stroke",
                  borderRadius: 1,
                }}
              />
              <Typography
                variant="caption"
                sx={{ color: "text.primary", fontSize: "0.75rem" }}
              >
                Volume
              </Typography>
            </Stack>
            {xReferenceLines.length > 0 && (
              <Stack direction="row" spacing={0.75} alignItems="center">
                <Box
                  sx={{
                    width: 10,
                    height: 0,
                    borderTop: (theme) =>
                      `2px dashed ${theme.palette.error.main}`,
                  }}
                />
                <Typography
                  variant="caption"
                  sx={{ color: "text.primary", fontSize: "0.75rem" }}
                >
                  Clearing Price
                </Typography>
              </Stack>
            )}
          </Stack>
        </Stack>

        <Box
          sx={{
            width: "100%",
            height: { xs: 280, sm: 330, md: 343 },
            "& svg:focus": {
              outline: "none",
            },
            "& svg > g:focus": {
              outline: "none",
            },
          }}
        >
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={series}
              margin={{
                top: 24,
                right: 40,
                bottom: 20,
                left: 40,
              }}
            >
              <defs>
                <linearGradient id="colorRate" x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="0%"
                    stopColor={theme.palette.chart.fill}
                    stopOpacity={0.5}
                  />
                  <stop
                    offset="100%"
                    stopColor={theme.palette.chart.fill}
                    stopOpacity={0}
                  />
                </linearGradient>
              </defs>

              <XAxis
                type="number"
                scale="linear"
                reversed
                dataKey="label"
                stroke={theme.palette.primary.main}
                interval="preserveStartEnd"
                label={{
                  value: "Price (USDC)",
                  position: "insideBottom",
                  offset: -10,
                  style: { fill: theme.palette.primary.main },
                  fontSize: 12,
                  fontWeight: 400,
                }}
                tickLine={false}
                domain={["dataMin", "dataMax"]}
                tickFormatter={(v) => formatAuto(v)}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                tick={false}
                label={{
                  value: "Volume (SPEC)",
                  angle: -90,
                  position: "insideLeft",
                  style: { fill: theme.palette.primary.main },
                  fontSize: 12,
                  fontWeight: 400,
                }}
                tickFormatter={(v) => formatAuto(v)}
              />

              <Tooltip
                contentStyle={{
                  backgroundColor: theme.palette.background.paper,
                  border: `1px solid ${theme.palette.border.bubble}`,
                  borderRadius: "8px",
                }}
                labelStyle={{ color: theme.palette.primary.main }}
                labelFormatter={(label) => {
                  const price =
                    typeof label === "number" || typeof label === "string"
                      ? label
                      : 0;
                  return [`Price: ${formatAuto(price)} USDC`];
                }}
                formatter={(value) => [
                  `${formatAuto((value as number | string) ?? 0)} SPEC`,
                  "Volume",
                ]}
              />
              <Area
                type="linear"
                dataKey="value"
                dot={false}
                stroke={theme.palette.chart.stroke}
                strokeWidth={2}
                fill="url(#colorRate)"
              />

              {xReferenceLines.map(({ value, label }) => (
                <ReferenceLine
                  key={value}
                  x={value}
                  stroke={theme.palette.error.main}
                  strokeDasharray="3 3"
                >
                  <Label
                    value={`${label}: ${formatAuto(value)} USDC`}
                    position="top"
                    offset={10}
                    style={{
                      fill: theme.palette.error.main,
                      fontSize: 10,
                      fontWeight: 600,
                    }}
                  />
                </ReferenceLine>
              ))}
            </AreaChart>
          </ResponsiveContainer>
        </Box>
      </Paper>
    </Stack>
  );
};
