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
