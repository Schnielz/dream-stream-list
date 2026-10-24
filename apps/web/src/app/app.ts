import { ChangeDetectionStrategy, Component } from '@angular/core';
import { createHealthResponse } from '@dream-stream/contracts';

@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.html',
})
export class App {
  protected readonly bootstrapStatus = createHealthResponse().status;
}
