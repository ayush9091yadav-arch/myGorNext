import { Module } from '@nestjs/common';
import { IssuesController } from './issues.controller.js';
import { TeamController } from './team.controller.js';

/** Your GroNext team and "Report a problem" (plan 9). */
@Module({ controllers: [TeamController, IssuesController] })
export class TeamModule {}
