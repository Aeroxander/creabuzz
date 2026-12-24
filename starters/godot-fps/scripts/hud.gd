extends CanvasLayer


func _on_health_updated(health):
	$Health.text = str(health) + "%"


func _on_score_updated(score: int) -> void:
	$Score.text = "SCORE " + str(score)
