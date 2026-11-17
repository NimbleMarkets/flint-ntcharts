package raster

import (
	"encoding/json"
	"fmt"
	"sort"
	"time"
)

// Sanitize reshapes the ECharts options flint emits into what go-analyze's
// ECharts parser accepts. It never fails: input it cannot parse is returned
// unchanged, so the caller sees go-analyze's own error.
//
// What it changes:
//   - data points: a leading date string becomes epoch milliseconds, a leading
//     category name is dropped, and trailing non-numeric values (a scatter
//     point's colour group) are cut, leaving the numbers go-analyze reads
//     (candlestick tuples are left whole for restoreCandlesticks, and on a
//     time axis a point whose time cannot be read is dropped);
//   - pie radius: an [inner, outer] pair becomes its outer radius, and a bare
//     number becomes a string, as go-analyze expects;
//   - legend: position "middle" becomes "center", and {name} entries become
//     plain names;
//   - time axes: go-analyze has none, and reads a [time, value] point's time
//     as its value, so a time x axis becomes categories of the series' times,
//     in order (evenly spaced), and each series a value per category. Where
//     a series has no point at a time, a line gets the value its segment
//     passes through there (go-analyze cannot connect across nulls) and
//     other series get null;
//   - value axes: an axis without scale: true, min or max gets min 0 when its
//     data are all non-negative (max 0 when all non-positive), since ECharts
//     includes zero there and go-analyze fits the axis to the data instead.
func Sanitize(option []byte) []byte {
	var o map[string]any
	if json.Unmarshal(option, &o) != nil {
		return option
	}
	if lg, ok := o["legend"].(map[string]any); ok {
		sanitizeLegend(lg)
	}
	series, _ := o["series"].([]any)
	xs := axes(o["xAxis"])
	for _, s := range series {
		if sm, ok := s.(map[string]any); ok {
			i := axisIndex(sm["xAxisIndex"])
			onTime := cartesian[fmt.Sprint(sm["type"])] && i < len(xs) && xs[i]["type"] == "time"
			sanitizeSeries(sm, onTime)
		}
	}
	timeToCategories(o, series)
	includeZero(o, series)
	out, err := json.Marshal(o)
	if err != nil {
		return option
	}
	return out
}

func sanitizeLegend(lg map[string]any) {
	for _, k := range []string{"left", "right", "top", "bottom"} {
		if v, ok := lg[k].(string); ok && v == "middle" {
			lg[k] = "center"
		}
	}
	if d, ok := lg["data"].([]any); ok {
		for i, e := range d {
			if m, ok := e.(map[string]any); ok {
				if n, ok := m["name"].(string); ok {
					d[i] = n
				}
			}
		}
	}
}

// sanitizeSeries reshapes one series. onTime says its x axis is a time axis,
// where a point's first slot must be a time.
func sanitizeSeries(s map[string]any, onTime bool) {
	switch r := s["radius"].(type) {
	case []any:
		if len(r) > 0 {
			s["radius"] = fmt.Sprint(r[len(r)-1])
		}
	case float64:
		s["radius"] = fmt.Sprint(r)
	}
	if s["type"] == "candlestick" {
		return // restoreCandlesticks reads the tuples as flint wrote them
	}
	point := func(arr []any) any {
		if onTime && len(arr) > 0 {
			// numericValues drops a leading string it cannot read as a date,
			// which would leave the point's value in the time slot.
			if str, isStr := arr[0].(string); isStr {
				if _, ok := parseDate(str); !ok {
					return nil
				}
			}
		}
		return numericValues(arr)
	}
	if d, ok := s["data"].([]any); ok {
		for i, e := range d {
			switch t := e.(type) {
			case []any:
				d[i] = point(t)
			case map[string]any:
				// {"value": [...], "itemStyle": ...}: the same point, wrapped.
				if arr, ok := t["value"].([]any); ok {
					t["value"] = point(arr)
				}
			}
		}
	}
}

// numericValues keeps the numbers of a data point. A string in the first slot
// is a date (converted) or a category name (dropped); a string anywhere later
// ends the point, since those are extra dimensions go-analyze cannot read.
func numericValues(point []any) []any {
	out := make([]any, 0, len(point))
	for i, v := range point {
		switch t := v.(type) {
		case float64, nil:
			out = append(out, t)
		case string:
			if i != 0 {
				return out
			}
			if ms, ok := parseDate(t); ok {
				out = append(out, ms)
			}
		default:
			return out
		}
	}
	return out
}

func parseDate(s string) (float64, bool) {
	for _, layout := range []string{time.RFC3339, "2006-01-02T15:04:05", "2006-01-02 15:04:05", "2006-01-02", "2006-01", "2006"} {
		if t, err := time.Parse(layout, s); err == nil {
			return float64(t.UnixMilli()), true
		}
	}
	return 0, false
}

// includeZero gives each value axis the zero ECharts would include. An axis
// whose data cross zero already shows it; one with scale: true, a min or a max
// is left as it is.
func includeZero(o map[string]any, series []any) {
	xs, ys := axes(o["xAxis"]), axes(o["yAxis"])
	for _, ax := range []struct {
		list  []map[string]any
		other []map[string]any
		index string
		dim   int
		def   string
	}{
		{xs, ys, "xAxisIndex", 0, "category"},
		{ys, xs, "yAxisIndex", 1, "value"},
	} {
		for i, a := range ax.list {
			if !isValueAxis(a, ax.def) || a["scale"] == true || a["min"] != nil || a["max"] != nil {
				continue
			}
			// A bare number belongs to the value axis facing a category axis, or
			// to y when both are value axes.
			bare := ax.dim == 1 || (i < len(ax.other) && !isValueAxis(ax.other[i], "value"))
			lo, hi, seen := 0.0, 0.0, false
			for _, s := range series {
				sm, ok := s.(map[string]any)
				if !ok || !cartesian[fmt.Sprint(sm["type"])] || axisIndex(sm[ax.index]) != i {
					continue
				}
				data, _ := sm["data"].([]any)
				for _, d := range data {
					v, ok := pointValue(d, ax.dim, bare)
					if !ok {
						continue
					}
					if !seen || v < lo {
						lo = v
					}
					if !seen || v > hi {
						hi = v
					}
					seen = true
				}
			}
			switch {
			case !seen:
			case lo >= 0:
				a["min"] = 0
			case hi <= 0:
				a["max"] = 0
			}
		}
	}
}

// cartesian lists the series types drawn against x and y axes.
var cartesian = map[string]bool{"bar": true, "line": true, "scatter": true, "effectScatter": true, "pictorialBar": true}

// axes returns an option's xAxis or yAxis as a list; ECharts takes an object
// or an array.
func axes(v any) []map[string]any {
	switch t := v.(type) {
	case map[string]any:
		return []map[string]any{t}
	case []any:
		out := make([]map[string]any, 0, len(t))
		for _, e := range t {
			m, _ := e.(map[string]any)
			if m == nil {
				m = map[string]any{}
			}
			out = append(out, m)
		}
		return out
	}
	return nil
}

func isValueAxis(a map[string]any, def string) bool {
	t, ok := a["type"].(string)
	if !ok {
		t = def
	}
	return t == "value"
}

func axisIndex(v any) int {
	if f, ok := v.(float64); ok {
		return int(f)
	}
	return 0
}

// pointValue is a data point's value in dimension dim: a [x, y] pair's own
// slot, or a bare value (a number or a one-value point) when bare is set.
func pointValue(d any, dim int, bare bool) (float64, bool) {
	switch t := d.(type) {
	case float64:
		return t, bare
	case map[string]any:
		return pointValue(t["value"], dim, bare)
	case []any:
		if len(t) == 1 {
			return pointValue(t[0], dim, bare)
		}
		if dim < len(t) {
			f, ok := t[dim].(float64)
			return f, ok
		}
	}
	return 0, false
}

// timeToCategories turns each time x axis into categories of the times its
// series' points carry (epoch milliseconds, after sanitizeSeries), and those
// series into one value per category.
func timeToCategories(o map[string]any, series []any) {
	for i, a := range axes(o["xAxis"]) {
		if a["type"] != "time" {
			continue
		}
		var on []map[string]any
		// Reserve enough slots for every occurrence within any one series.
		// Several observations can share a time, especially in scatter plots.
		counts := map[float64]int{}
		var times []float64
		for _, s := range series {
			sm, ok := s.(map[string]any)
			if !ok || !cartesian[fmt.Sprint(sm["type"])] || axisIndex(sm["xAxisIndex"]) != i {
				continue
			}
			on = append(on, sm)
			occurrences := map[float64]int{}
			data, _ := sm["data"].([]any)
			for _, d := range data {
				if t, _, ok := timePoint(d); ok {
					occurrences[t]++
					if occurrences[t] > counts[t] {
						counts[t] = occurrences[t]
						times = append(times, t)
					}
				}
			}
		}
		if len(times) == 0 {
			continue
		}
		sort.Float64s(times)
		at := make(map[float64]int, len(times))
		labels := make([]any, len(times))
		for j, t := range times {
			if _, exists := at[t]; !exists {
				at[t] = j
			}
			labels[j] = timeLabel(t)
		}
		for _, sm := range on {
			data, _ := sm["data"].([]any)
			values := make([]any, len(times))
			own := make([]bool, len(times)) // slots holding one of the series' own points
			occurrences := map[float64]int{}
			for _, d := range data {
				if t, v, ok := timePoint(d); ok {
					j := at[t] + occurrences[t]
					values[j], own[j] = v, true
					occurrences[t]++
				}
			}
			if sm["type"] == "line" {
				bridgeLine(values, own, times)
			}
			sm["data"] = values
		}
		a["type"], a["data"] = "category", labels
		delete(a, "min")
		delete(a, "max")
		if l, ok := a["axisLabel"].(map[string]any); ok {
			delete(l, "formatter") // An ECharts time template, which go-analyze would print.
		}
	}
}

// bridgeLine fills the slots a line series has no point for, between two of
// its own points, with the value its segment has at that time. On a real time
// axis the line would run straight through; here every other series' time is
// a category of its own, and go-analyze breaks a line at each null. A null
// the series carries itself stays a gap, and so do the slots before its first
// point and after its last.
func bridgeLine(values []any, own []bool, times []float64) {
	prev := -1
	for j := range values {
		if !own[j] {
			continue
		}
		if prev >= 0 && j > prev+1 {
			a, aok := values[prev].(float64)
			b, bok := values[j].(float64)
			if aok && bok {
				span := times[j] - times[prev]
				for k := prev + 1; k < j; k++ {
					f := 0.0
					if span > 0 {
						f = (times[k] - times[prev]) / span
					}
					values[k] = a + f*(b-a)
				}
			}
		}
		prev = j
	}
}

// timePoint reads a [time, value] point, bare or as an object's "value"; a
// missing value is null.
func timePoint(d any) (t float64, v any, ok bool) {
	if m, isObj := d.(map[string]any); isObj {
		d = m["value"]
	}
	p, _ := d.([]any)
	if len(p) < 1 {
		return 0, nil, false
	}
	if t, ok = p[0].(float64); !ok {
		return 0, nil, false
	}
	if len(p) > 1 {
		if f, isNum := p[1].(float64); isNum {
			v = f
		}
	}
	return t, v, true
}

// timeLabel names a time as a category: the day, and the minute when it is
// not midnight UTC.
func timeLabel(ms float64) string {
	t := time.UnixMilli(int64(ms)).UTC()
	if t.Hour() == 0 && t.Minute() == 0 && t.Second() == 0 {
		return t.Format("2006-01-02")
	}
	return t.Format("2006-01-02 15:04")
}
