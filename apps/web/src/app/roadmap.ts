import {
  ChangeDetectionStrategy,
  Component,
  computed,
  signal,
} from '@angular/core';
import {
  phaseLabels,
  roadmapSnapshot,
  statusLabels,
  type RoadmapPhase,
  type RoadmapStatus,
} from './roadmap-data';

@Component({
  selector: 'app-roadmap',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './roadmap.html',
  styleUrl: './roadmap.css',
})
export class Roadmap {
  protected readonly snapshot = roadmapSnapshot;
  protected readonly phaseLabels = phaseLabels;
  protected readonly statusLabels = statusLabels;
  protected readonly phases: readonly { id: RoadmapPhase; number: string }[] = [
    { id: 'v1', number: '01' },
    { id: 'mvp', number: '02' },
    { id: 'full', number: '03' },
    { id: 'later', number: '04' },
  ];
  protected readonly selectedPhase = signal<RoadmapPhase | 'all'>('all');
  protected readonly expanded = signal<string | null>(null);
  protected readonly visibleEpics = computed(() =>
    this.snapshot.epics.filter(
      (epic) =>
        this.selectedPhase() === 'all' || epic.phase === this.selectedPhase(),
    ),
  );
  protected readonly progressRows = computed(() =>
    this.visibleEpics().map((epic) => ({
      id: epic.id,
      title: epic.title,
      total: epic.features.length,
      done: epic.features.filter((feature) => feature.status === 'delivered')
        .length,
      inProgress: epic.features.filter(
        (feature) =>
          feature.status === 'active' || feature.status === 'evidence',
      ).length,
      open: epic.features.filter(
        (feature) =>
          feature.status === 'planned' || feature.status === 'paused',
      ).length,
      paused: epic.features.filter((feature) => feature.status === 'paused')
        .length,
    })),
  );
  protected readonly counts = this.snapshot.epics
    .flatMap((epic) => epic.features)
    .reduce(
      (result, feature) => {
        result[feature.status]++;
        return result;
      },
      { delivered: 0, active: 0, evidence: 0, planned: 0, paused: 0 } as Record<
        RoadmapStatus,
        number
      >,
    );

  protected selectPhase(phase: RoadmapPhase | 'all'): void {
    this.selectedPhase.set(phase);
    this.expanded.set(null);
  }

  protected toggleEpic(id: string): void {
    this.expanded.update((current) => (current === id ? null : id));
  }

  protected issueUrl(issue: number): string {
    return `https://github.com/Schnielz/dream-stream-list/issues/${issue}`;
  }
}
