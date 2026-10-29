package compile

import (
	"context"
	"encoding/json"
	"reflect"
	"testing"

	"github.com/NimbleMarkets/flint-ntcharts/envelope"
)

func TestBarCategoryOrderAcrossRenderers(t *testing.T) {
	ctx := context.Background()
	r, err := New(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close(ctx)
	for _, tc := range []struct {
		name   string
		rows   string
		labels []string
		values []float64
	}{
		{"compass", `[{"region":"North","revenue":100.5},{"region":"South","revenue":81.6},{"region":"East","revenue":121.1},{"region":"West","revenue":73.5}]`, []string{"North", "East", "South", "West"}, []float64{100.5, 121.1, 81.6, 73.5}},
		{"months", `[{"region":"Mar","revenue":3},{"region":"Jan","revenue":1},{"region":"Feb","revenue":2}]`, []string{"Jan", "Feb", "Mar"}, []float64{1, 2, 3}},
	} {
		for _, horizontal := range []bool{false, true} {
			name := tc.name
			if horizontal {
				name += "-horizontal"
			}
			t.Run(name, func(t *testing.T) {
				x, y := "region", "revenue"
				if horizontal {
					x, y = y, x
				}
				input := []byte(`{"data":{"values":` + tc.rows + `},"chart_spec":{"chartType":"Bar Chart","encodings":{"x":{"field":"` + x + `"},"y":{"field":"` + y + `"}}}}`)
				s, _, err := r.Compile(ctx, input)
				if err != nil {
					t.Fatal(err)
				}
				if !reflect.DeepEqual(s.XAxis.Labels, tc.labels) {
					t.Fatalf("text labels %v, want %v", s.XAxis.Labels, tc.labels)
				}
				var values []float64
				for _, p := range s.Data.Series[0].Values {
					values = append(values, p.Y)
				}
				if !reflect.DeepEqual(values, tc.values) {
					t.Fatalf("text values %v, want %v", values, tc.values)
				}
				raster, err := r.CompileResult(ctx, input, envelope.WithRenderer("raster"))
				if err != nil {
					t.Fatal(err)
				}
				var option struct {
					XAxis  struct{ Data []string }
					YAxis  struct{ Data []string }
					Series []struct{ Data []float64 }
				}
				if err := json.Unmarshal(raster.ECharts, &option); err != nil {
					t.Fatal(err)
				}
				labels := option.XAxis.Data
				if horizontal {
					labels = option.YAxis.Data
				}
				if !reflect.DeepEqual(labels, tc.labels) || len(option.Series) != 1 || !reflect.DeepEqual(option.Series[0].Data, tc.values) {
					t.Fatalf("raster mismatch: %s", raster.ECharts)
				}
			})
		}
	}
}
