---
featured_order: 3
homepage_label: Creative Machines Lab
homepage_period: "2026"
homepage_summary: "Built two differentiable soft-robot simulators and evaluated methods for optimizing robot morphology and control."
title: "Voxel-Based Soft Robot Co-Design"
tags: [Soft Robotics, Differentiable Simulation, Morphology Optimization]
date: 2025-08-01
project_context: "Creative Machines Lab · Feb–Jun 2026"
excerpt_text: "Two differentiable GPU simulators for studying how the body and controller of voxel-based soft robots affect locomotion."
---

I studied how to optimize the body and controller of voxel-based soft robots for locomotion at Columbia’s Creative Machines Lab, advised by Prof. Hod Lipson.

## My contributions

I built two differentiable GPU simulators for the project.

- **Diff-CoDesign (Taichi)** used differentiable physics for gradient-based optimization.
- **VoxelCoDesign (NVIDIA Warp)** batched mass–spring rollouts to evaluate candidate designs in parallel.

I implemented and evaluated reinforcement learning, evolution strategies, and evolutionary algorithms for morphology search. I used differentiable physics to optimize robot control and tested gradient-based refinement of an existing morphology.

## Simulation throughput

The Warp simulator ran **200 parallel forward rollouts at ~70 simulation FPS each**. Each rollout ran for 12,566 physics steps, and the full batch took 5.1 seconds, including topology setup and upload. The FPS calculation uses the simulator’s replay convention of 33 physics steps per frame.

## Morphology optimization

I used gradient traces to diagnose material refinement on a fixed topology. Persistent gradient noise limited how reliably gradient-based optimization could improve the robot’s morphology.

## Demo

{% assign moonfall_url = '/assets/img/projects/voxel-soft-robot/moonfall.mp4' | relative_url %}
<figure>
  <video controls playsinline preload="metadata" aria-label="Moonfall demo">
    <source src="{{ moonfall_url }}" type="video/mp4">
    <a href="{{ moonfall_url }}">Open the Moonfall video</a>
  </video>
  <figcaption class="fig-cap">Here's a funny demo I made using VoxelCoDesign &amp; CG technique I learnt this semester. Hope you enjoy!</figcaption>
</figure>
