package raster

import (
	"encoding/json"
	"fmt"
	"testing"

	"github.com/go-analyze/charts"
)

// candleOption is an ECharts candlestick option as flint emits it: n candles,
// each [open, close, low, high], rising by 1 per candle.
func candleOption(n int) []byte {
	var labels []string
	var data [][4]float64
	for i := range n {
		o := float64(100 + i)
		labels = append(labels, fmt.Sprintf("d%d", i))
		data = append(data, [4]float64{o, o + 0.5, o - 1, o + 2})
	}
	opt, _ := json.Marshal(map[string]any{
		"xAxis":  map[string]any{"type": "category", "data": labels},
		"yAxis":  map[string]any{"type": "value", "scale": true},
		"series": []any{map[string]any{"type": "candlestick", "data": data}},
	})
	return opt
}

func TestRestoreCandlesticks(t *testing.T) {
	// 3 candles (not a multiple of 4, which go-analyze drew flat) and 4 (which it regrouped).
	for _, n := range []int{3, 4} {
		option := candleOption(n)
		var eo charts.EChartsOption
		if err := json.Unmarshal(option, &eo); err != nil {
			t.Fatal(err)
		}
		opt, err := eo.ToOption()
		if err != nil {
			t.Fatal(err)
		}
		if err := restoreCandlesticks(&opt, option); err != nil {
			t.Fatal(err)
		}
		got := opt.SeriesList[0].Values
		if len(got) != 4*n {
			t.Fatalf("n=%d: got %d values, want %d", n, len(got), 4*n)
		}
		for i := range n {
			o := float64(100 + i)
			want := []float64{o, o + 2, o - 1, o + 0.5} // open, high, low, close
			if fmt.Sprint(got[4*i:4*i+4]) != fmt.Sprint(want) {
				t.Errorf("n=%d candle %d: got %v, want %v", n, i, got[4*i:4*i+4], want)
			}
		}
	}
}

func TestRestoreCandlesticksItems(t *testing.T) {
	option := []byte(`{"xAxis":{"type":"category","data":["a","b","c"]},"yAxis":{"type":"value"},"series":[
		{"type":"pie","data":[{"name":"x","value":1},{"name":"y","value":2}]},
		{"type":"candlestick","data":[{"value":[1,2,0,3]},null,[1,"-",0,3]]}]}`)
	var eo charts.EChartsOption
	if err := json.Unmarshal(option, &eo); err != nil {
		t.Fatal(err)
	}
	opt, err := eo.ToOption()
	if err != nil {
		t.Fatal(err)
	}
	if err := restoreCandlesticks(&opt, option); err != nil {
		t.Fatal(err)
	}
	null := charts.GetNullValue()
	want := []float64{1, 3, 0, 2, null, null, null, null, 1, 3, 0, null}
	// The pie expands to two series ahead of the candlesticks.
	if got := opt.SeriesList[2].Values; fmt.Sprint(got) != fmt.Sprint(want) {
		t.Errorf("got %v, want %v", got, want)
	}

	bad := []byte(`{"series":[{"type":"candlestick","data":[[1,2,3]]}]}`)
	if err := json.Unmarshal(bad, &eo); err != nil {
		t.Fatal(err)
	}
	opt, err = eo.ToOption()
	if err != nil {
		t.Fatal(err)
	}
	if err := restoreCandlesticks(&opt, bad); err == nil {
		t.Error("3-value candle: want error")
	}
}

func TestRenderCandlesticks(t *testing.T) {
	for _, n := range []int{30, 60} {
		if _, err := Render(candleOption(n), 600, 400); err != nil {
			t.Errorf("n=%d: %v", n, err)
		}
	}
}

// A gap inside a candle, a missing candle, an object-wrapped candle and a
// candle with its date in front all reach the renderer through Render, which
// sanitizes the option first.
func TestRenderCandlestickGapsAndDates(t *testing.T) {
	option := []byte(`{"xAxis":{"type":"category","data":["a","b","c","d","e"]},"yAxis":{"type":"value","scale":true},"series":[
		{"type":"candlestick","data":[[10,12,9,13],[11,"-",10,14],null,{"value":[12,13,11,15]},["2026-01-05",13,14,12,16]]}]}`)
	if _, err := Render(option, 600, 400); err != nil {
		t.Fatal(err)
	}

	var eo charts.EChartsOption
	sanitized := Sanitize(option)
	if err := json.Unmarshal(sanitized, &eo); err != nil {
		t.Fatal(err)
	}
	opt, err := eo.ToOption()
	if err != nil {
		t.Fatal(err)
	}
	if err := restoreCandlesticks(&opt, sanitized); err != nil {
		t.Fatal(err)
	}
	null := charts.GetNullValue()
	want := []float64{10, 13, 9, 12, 11, 14, 10, null, null, null, null, null, 12, 15, 11, 13, 13, 16, 12, 14}
	if got := opt.SeriesList[0].Values; fmt.Sprint(got) != fmt.Sprint(want) {
		t.Errorf("got %v, want %v", got, want)
	}

	short := []byte(`{"xAxis":{"type":"category","data":["a"]},"yAxis":{"type":"value"},"series":[{"type":"candlestick","data":[[1,2,3]]}]}`)
	if _, err := Render(short, 600, 400); err == nil {
		t.Error("3-value candle: want error")
	}
}

// go-analyze expands a doughnut into one series per slice, like a pie; the
// candlesticks after it must still get their own data.
func TestRestoreCandlesticksAfterDoughnut(t *testing.T) {
	option := []byte(`{"xAxis":{"type":"category","data":["a"]},"yAxis":{"type":"value"},"series":[
		{"type":"doughnut","data":[{"name":"x","value":1},{"name":"y","value":2},{"name":"z","value":3}]},
		{"type":"candlestick","data":[[1,2,0,3]]}]}`)
	var eo charts.EChartsOption
	if err := json.Unmarshal(option, &eo); err != nil {
		t.Fatal(err)
	}
	opt, err := eo.ToOption()
	if err != nil {
		t.Fatal(err)
	}
	if err := restoreCandlesticks(&opt, option); err != nil {
		t.Fatal(err)
	}
	for i, s := range opt.SeriesList {
		switch s.Type {
		case charts.ChartTypeCandlestick:
			if fmt.Sprint(s.Values) != fmt.Sprint([]float64{1, 3, 0, 2}) {
				t.Errorf("candlestick series %d: got %v", i, s.Values)
			}
		default:
			if len(s.Values) != 1 {
				t.Errorf("series %d (%s): values overwritten: %v", i, s.Type, s.Values)
			}
		}
	}
}
