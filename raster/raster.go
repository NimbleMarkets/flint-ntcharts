// Package raster draws ECharts options as images, using go-analyze/charts.
//
// flint's ECharts backend can describe far more chart types than the ntcharts
// text renderer draws (grouped bars, pies, radars, ...). Render turns one of
// those options into an image that picture.Model can show with Kitty graphics
// or its glyph fallback.
//
// go-analyze renders only part of what flint emits, and some of what it
// cannot draw it draws as an empty plot without returning an error. Render
// reports that case as [ErrBlank], so callers can fall back to a text chart
// instead of showing nothing.
package raster

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/png"

	"github.com/go-analyze/charts"
)

// ErrBlank is returned when the chart rendered without error but drew no data.
var ErrBlank = errors.New("raster: chart rendered blank")

// Render draws the ECharts option (as flint emits it) at w×h pixels. It
// returns [ErrBlank] when the chart's data drew nothing.
func Render(option []byte, w, h int) (image.Image, error) {
	img, ink, err := render(Sanitize(option), w, h)
	if err != nil {
		return nil, err
	}
	if ink < inkThreshold {
		return nil, ErrBlank
	}
	return img, nil
}

// dataInk is the share of the image the chart's data draws in colour, for
// calibrating and testing the blank check.
func dataInk(option []byte, w, h int) (float64, error) {
	_, ink, err := render(option, w, h)
	return ink, err
}

// inkThreshold is the data-ink share below which a chart counts as blank.
// Sparse scatter plots measure about 0.0016 and charts that drew nothing
// measure 0 (see TestDataInkIgnoresTheLegend), so the bar sits between them.
const inkThreshold = 0.0003

func render(option []byte, w, h int) (image.Image, float64, error) {
	if w <= 0 || h <= 0 {
		return nil, 0, fmt.Errorf("raster: bad size %dx%d", w, h)
	}
	full, err := renderImage(option, w, h)
	if err != nil {
		return nil, 0, err
	}
	ink := saturatedShare(full)
	// Axes, grid lines and text are gray, but a legend's swatches are
	// saturated, so a chart whose series drew nothing can still show colour.
	// Subtract what the same chart shows with every series' data removed.
	if bare, ok := withoutData(option); ok {
		if empty, err := renderImage(bare, w, h); err == nil {
			ink -= saturatedShare(empty)
		}
	}
	return full, ink, nil
}

func renderImage(option []byte, w, h int) (image.Image, error) {
	buf, err := renderPNG(option, w, h)
	if err != nil {
		return nil, err
	}
	img, err := png.Decode(bytes.NewReader(buf))
	if err != nil {
		return nil, fmt.Errorf("raster: decode PNG: %w", err)
	}
	return img, nil
}

// withoutData returns the option with every series' data emptied, keeping
// axes, legend and series names.
func withoutData(option []byte) ([]byte, bool) {
	var o map[string]any
	if json.Unmarshal(option, &o) != nil {
		return nil, false
	}
	series, _ := o["series"].([]any)
	for _, s := range series {
		if sm, ok := s.(map[string]any); ok {
			if _, has := sm["data"]; has {
				sm["data"] = []any{}
			}
		}
	}
	out, err := json.Marshal(o)
	return out, err == nil
}

func renderPNG(option []byte, w, h int) (buf []byte, err error) {
	// go-analyze panics on some option shapes; report them as errors.
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("raster: render panic: %v", r)
		}
	}()
	var eo charts.EChartsOption
	if err := json.Unmarshal(option, &eo); err != nil {
		return nil, fmt.Errorf("raster: parse ECharts option: %w", err)
	}
	opt, err := eo.ToOption()
	if err != nil {
		return nil, fmt.Errorf("raster: convert ECharts option: %w", err)
	}
	if err := restoreCandlesticks(&opt, option); err != nil {
		return nil, err
	}
	p, err := charts.Render(opt, charts.DimensionsOptionFunc(w, h), charts.PNGOutputOptionFunc())
	if err != nil {
		return nil, fmt.Errorf("raster: render: %w", err)
	}
	return p.Bytes()
}

// restoreCandlesticks gives each candlestick series in opt its OHLC data.
//
// go-analyze converts full OHLC tuples itself, but draws a short tuple as a
// flat candle and has no notion of a gap inside one. This keeps a strict
// four-value check and explicit gap handling instead.
//
// Candlestick series are matched by type and order: go-analyze expands some
// series types (pie, doughnut, radar, funnel) into one series per data item,
// so positions in opt.SeriesList do not line up with the option's series.
func restoreCandlesticks(opt *charts.ChartOption, option []byte) error {
	var o struct {
		Series []struct {
			Type string            `json:"type"`
			Data []json.RawMessage `json:"data"`
		} `json:"series"`
	}
	if err := json.Unmarshal(option, &o); err != nil {
		return fmt.Errorf("raster: parse ECharts series: %w", err)
	}
	var converted []int // indexes of the candlestick series in opt.SeriesList
	for i, s := range opt.SeriesList {
		if s.Type == charts.ChartTypeCandlestick {
			converted = append(converted, i)
		}
	}
	n := 0
	for _, s := range o.Series {
		if s.Type != charts.ChartTypeCandlestick {
			continue
		}
		if n >= len(converted) {
			return fmt.Errorf("raster: candlestick series %d not in the converted chart", n)
		}
		values := make([]float64, 0, 4*len(s.Data))
		for _, item := range s.Data {
			oclh, err := candleValues(item)
			if err != nil {
				return err
			}
			values = append(values, oclh[0], oclh[3], oclh[2], oclh[1])
		}
		opt.SeriesList[converted[n]].Values = values
		n++
	}
	return nil
}

// candleValues parses an ECharts candlestick data item, [open, close, low,
// high] or {"value": [...]}. A missing candle (null or "-") is all null
// values. A fifth, leading string is the candle's date or category, which the
// x axis already carries, and is ignored.
func candleValues(item json.RawMessage) ([4]float64, error) {
	null := charts.GetNullValue()
	item = bytes.TrimSpace(item)
	if len(item) > 0 && item[0] == '{' {
		var obj struct {
			Value json.RawMessage `json:"value"`
		}
		if err := json.Unmarshal(item, &obj); err != nil {
			return [4]float64{}, fmt.Errorf("raster: parse candlestick item: %w", err)
		}
		item = bytes.TrimSpace(obj.Value)
	}
	if len(item) == 0 || item[0] != '[' {
		return [4]float64{null, null, null, null}, nil
	}
	var raw []json.RawMessage
	if err := json.Unmarshal(item, &raw); err != nil {
		return [4]float64{}, fmt.Errorf("raster: parse candlestick item: %w", err)
	}
	if len(raw) == 5 && len(bytes.TrimSpace(raw[0])) > 0 && bytes.TrimSpace(raw[0])[0] == '"' {
		raw = raw[1:]
	}
	if len(raw) != 4 {
		return [4]float64{}, fmt.Errorf("raster: candlestick item has %d values, want 4 (open, close, low, high)", len(raw))
	}
	var v [4]float64
	for i, r := range raw {
		v[i] = null
		if err := json.Unmarshal(r, &v[i]); err != nil {
			v[i] = null // null or "-"
		}
	}
	return v, nil
}

// saturatedShare is the fraction of (sampled) pixels with a saturated colour.
// Series are drawn in saturated colours; axes, grid lines and labels are gray.
func saturatedShare(img image.Image) float64 {
	b := img.Bounds()
	const stride = 2
	var sampled, saturated int
	for y := b.Min.Y; y < b.Max.Y; y += stride {
		for x := b.Min.X; x < b.Max.X; x += stride {
			r, g, bl, _ := img.At(x, y).RGBA()
			sampled++
			if chroma(r>>8, g>>8, bl>>8) > 40 {
				saturated++
			}
		}
	}
	if sampled == 0 {
		return 0
	}
	return float64(saturated) / float64(sampled)
}

func chroma(r, g, b uint32) uint32 {
	hi, lo := max(r, g, b), min(r, g, b)
	return hi - lo
}
